import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decode } from "next-auth/jwt";
import { resolveAuthSecret } from "@/lib/auth-env";
import {
  authCookieOptions,
  consumeOutlookBridgeToken,
  isAllowedBridgeRequestOrigin,
  mintOutlookBridgeToken,
  mintSessionTokenFromBridge,
  OUTLOOK_BRIDGE_MAX_AGE_SEC,
  OUTLOOK_BRIDGE_SALT,
  readOutlookBridgeToken,
  sessionCookieName,
  type BridgeJtiStore,
} from "./outlook-dialog-bridge";

function createMemoryJtiStore(): BridgeJtiStore {
  const seen = new Set<string>();
  return {
    async consume(jtiHash: string): Promise<boolean> {
      if (seen.has(jtiHash)) return false;
      seen.add(jtiHash);
      return true;
    },
  };
}

describe("HIGH-08 Single-Use Outlook Dialog Bridge", () => {
  it("enforces tight 60s TTL, embeds unique jti, and rejects replays immediately", async () => {
    assert.equal(OUTLOOK_BRIDGE_MAX_AGE_SEC, 60);

    const store = createMemoryJtiStore();
    const tokenA = await mintOutlookBridgeToken({
      email: "user@standard.bio",
      name: "Test User",
      accessRole: "commercial",
      azureOid: "oid-abc",
    });
    const tokenB = await mintOutlookBridgeToken({
      email: "user@standard.bio",
      name: "Test User",
      accessRole: "commercial",
      azureOid: "oid-abc",
    });

    const payloadA = await readOutlookBridgeToken(tokenA);
    const payloadB = await readOutlookBridgeToken(tokenB);
    assert.ok(payloadA && payloadB);
    assert.notEqual(payloadA.bridgeJti, payloadB.bridgeJti);

    // TTL must be bounded to <= 60s.
    assert.equal(typeof payloadA.exp, "number");
    assert.equal(typeof payloadA.iat, "number");
    assert.ok((payloadA.exp as number) - (payloadA.iat as number) <= 60);

    // First claim succeeds; immediate replay fails with reason="replayed".
    const firstClaim = await consumeOutlookBridgeToken(tokenA, store);
    assert.equal(firstClaim.ok, true);

    const replayClaim = await consumeOutlookBridgeToken(tokenA, store);
    assert.equal(replayClaim.ok, false);
    if (!replayClaim.ok) {
      assert.equal(replayClaim.reason, "replayed");
    }

    // Concurrent double-claim race: exactly one succeeds.
    const [race1, race2] = await Promise.all([
      consumeOutlookBridgeToken(tokenB, store),
      consumeOutlookBridgeToken(tokenB, store),
    ]);
    assert.equal([race1.ok, race2.ok].filter(Boolean).length, 1);
  });

  it("fails closed when the JTI persistence store errors", async () => {
    const failingStore: BridgeJtiStore = {
      async consume() {
        throw new Error("DB unreachable");
      },
    };
    const token = await mintOutlookBridgeToken({ email: "user@standard.bio" });
    const result = await consumeOutlookBridgeToken(token, failingStore);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "store_error");
    }
  });

  it("uses distinct cryptographic salts between bridge JWE and session cookie JWE", async () => {
    const secret = resolveAuthSecret();
    const bridgeToken = await mintOutlookBridgeToken({
      email: "user@standard.bio",
      accessRole: "commercial",
    });

    // Bridge token cannot be decoded as a session cookie.
    const asSession = await decode({
      token: bridgeToken,
      secret,
      salt: sessionCookieName(false),
    }).catch(() => null);
    assert.equal(asSession, null);

    const bridgePayload = await readOutlookBridgeToken(bridgeToken);
    assert.ok(bridgePayload);
    const { token: sessionJwt } = await mintSessionTokenFromBridge(bridgePayload);

    // Session cookie cannot be decoded as a bridge token.
    const asBridge = await decode({
      token: sessionJwt,
      secret,
      salt: OUTLOOK_BRIDGE_SALT,
    }).catch(() => null);
    assert.equal(asBridge, null);

    // Secure cookie options must be HttpOnly, Secure, SameSite=None, Partitioned.
    const secureOpts = authCookieOptions(true);
    assert.equal(secureOpts.httpOnly, true);
    assert.equal(secureOpts.secure, true);
    assert.equal(secureOpts.sameSite, "none");
    assert.equal(secureOpts.partitioned, true);
  });

  it("enforces strict Origin / Referer validation on bridge endpoints", () => {
    const prodOrigin = "https://sb-crm-seven.vercel.app";

    assert.equal(
      isAllowedBridgeRequestOrigin(
        new Request(`${prodOrigin}/api/outlook/dialog-bridge/claim`, {
          method: "POST",
          headers: { origin: prodOrigin },
        }),
      ),
      true,
    );

    assert.equal(
      isAllowedBridgeRequestOrigin(
        new Request(`${prodOrigin}/api/outlook/dialog-bridge/claim`, {
          method: "POST",
          headers: { referer: `${prodOrigin}/outlook-addin` },
        }),
      ),
      true,
    );

    // Missing both Origin and Referer -> rejected.
    assert.equal(
      isAllowedBridgeRequestOrigin(
        new Request(`${prodOrigin}/api/outlook/dialog-bridge/claim`, {
          method: "POST",
        }),
      ),
      false,
    );

    // Cross-origin attacker -> rejected.
    assert.equal(
      isAllowedBridgeRequestOrigin(
        new Request(`${prodOrigin}/api/outlook/dialog-bridge/claim`, {
          method: "POST",
          headers: { origin: "https://evil.example" },
        }),
      ),
      false,
    );

    // Opaque "null" origin -> rejected.
    assert.equal(
      isAllowedBridgeRequestOrigin(
        new Request(`${prodOrigin}/api/outlook/dialog-bridge/claim`, {
          method: "POST",
          headers: { origin: "null" },
        }),
      ),
      false,
    );

    // Valid Origin paired with mismatched Referer -> rejected.
    assert.equal(
      isAllowedBridgeRequestOrigin(
        new Request(`${prodOrigin}/api/outlook/dialog-bridge/claim`, {
          method: "POST",
          headers: {
            origin: prodOrigin,
            referer: "https://evil.example/phish",
          },
        }),
      ),
      false,
    );
  });

  it("refuses local-dev placeholder secret in production", () => {
    const env = process.env as Record<string, string | undefined>;
    const savedNodeEnv = env.NODE_ENV;
    const savedAuthSecret = env.AUTH_SECRET;
    const savedNextAuthSecret = env.NEXTAUTH_SECRET;
    env.NODE_ENV = "production";
    env.AUTH_SECRET = "smartcrm-local-dev-secret";
    delete env.NEXTAUTH_SECRET;
    try {
      assert.throws(() => resolveAuthSecret(), /AUTH_SECRET or NEXTAUTH_SECRET/);
    } finally {
      if (savedNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = savedNodeEnv;
      if (savedAuthSecret === undefined) delete env.AUTH_SECRET;
      else env.AUTH_SECRET = savedAuthSecret;
      if (savedNextAuthSecret === undefined) delete env.NEXTAUTH_SECRET;
      else env.NEXTAUTH_SECRET = savedNextAuthSecret;
    }
  });
});
