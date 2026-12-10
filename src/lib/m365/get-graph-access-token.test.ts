import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encryptToken } from "@/lib/encryption";
import { verifyStoredM365TokenReadable } from "@/lib/m365-client";
import {
  GraphAccessTokenError,
  isGraphAccessDeniedError,
  resolveGraphAccessTokenWithDeps,
  runWithSharePointTokenCandidates,
} from "./get-graph-access-token";

describe("resolveGraphAccessTokenWithDeps", () => {
  it("prefers MICROSOFT_GRAPH_ACCESS_TOKEN when set", async () => {
    let called = false;
    const token = await resolveGraphAccessTokenWithDeps({
      envToken: "  env-token-123  ",
      getSessionUserId: async () => {
        called = true;
        return "user-1";
      },
      getActiveToken: async () => null,
    });
    assert.equal(token, "env-token-123");
    assert.equal(called, false);
  });

  it("prefers signed-in user's SharePoint-scoped integration when valid", async () => {
    const calls: Array<{ userId: string; scoped: boolean }> = [];
    const token = await resolveGraphAccessTokenWithDeps({
      getSessionUserId: async () => "user-a",
      getActiveToken: async (userId, options) => {
        calls.push({ userId, scoped: Boolean(options?.requiredAnyScopes?.length) });
        if (userId === "user-a" && options?.requiredAnyScopes?.length) {
          return { accessToken: "user-a-sp-token", integrationId: "int-a" };
        }
        return null;
      },
    });
    assert.equal(token, "user-a-sp-token");
    assert.deepEqual(calls, [{ userId: "user-a", scoped: true }]);
  });

  it("never falls back to another user's org integration when signed-in user has no valid token (CRIT-04)", async () => {
    const calls: Array<{ userId: string; scoped: boolean }> = [];
    await assert.rejects(
      () =>
        resolveGraphAccessTokenWithDeps({
          getSessionUserId: async () => "user-unreadable",
          getActiveToken: async (userId, options) => {
            calls.push({ userId, scoped: Boolean(options?.requiredAnyScopes?.length) });
            return null;
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof GraphAccessTokenError);
        assert.equal(error.code, "M365_RECONNECT_REQUIRED");
        return true;
      },
    );
    assert.deepEqual(calls, [
      { userId: "user-unreadable", scoped: true },
      { userId: "user-unreadable", scoped: false },
    ]);
  });

  it("throws GraphAccessTokenError without querying when session userId is missing", async () => {
    let queried = false;
    await assert.rejects(
      () =>
        resolveGraphAccessTokenWithDeps({
          getSessionUserId: async () => undefined,
          getActiveToken: async () => {
            queried = true;
            return { accessToken: "should-not-happen", integrationId: "int-x" };
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof GraphAccessTokenError);
        assert.equal(error.code, "M365_RECONNECT_REQUIRED");
        assert.doesNotMatch(error.message, /MICROSOFT_GRAPH_ACCESS_TOKEN/);
        return true;
      },
    );
    assert.equal(queried, false);
  });
});

describe("verifyStoredM365TokenReadable", () => {
  it("returns ok for a valid encrypted non-expired token", () => {
    const result = verifyStoredM365TokenReadable({
      accessToken: encryptToken("valid-access-token"),
      refreshToken: encryptToken("valid-refresh-token"),
      tokenExpiresAt: new Date(Date.now() + 30 * 60_000),
    });
    assert.deepEqual(result, { ok: true });
  });

  it("detects unreadable ciphertext encrypted with a different key", () => {
    const result = verifyStoredM365TokenReadable({
      accessToken: "enc:v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA",
      refreshToken: "enc:v1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA",
      tokenExpiresAt: new Date(Date.now() + 30 * 60_000),
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(
        result.reason === "TOKEN_UNREADABLE" ||
          result.reason === "ENCRYPTION_SECRET_MISSING",
      );
    }
  });

  it("rejects unprefixed plaintext tokens under strict decryption (MED-04)", () => {
    const result = verifyStoredM365TokenReadable({
      accessToken: "plaintext-unencrypted-token",
      refreshToken: null,
      tokenExpiresAt: new Date(Date.now() + 30 * 60_000),
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.ok(
        result.reason === "TOKEN_UNREADABLE" ||
          result.reason === "ENCRYPTION_SECRET_MISSING",
      );
    }
  });

  it("requires a decryptable refresh token when the access token is expired", () => {
    const result = verifyStoredM365TokenReadable({
      accessToken: encryptToken("expired-access-token"),
      refreshToken: null,
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    assert.deepEqual(result, { ok: false, reason: "REFRESH_TOKEN_MISSING" });
  });
});

describe("runWithSharePointTokenCandidates", () => {
  it("detects Graph 403 accessDenied errors", () => {
    assert.equal(
      isGraphAccessDeniedError(
        new Error('Graph API error (403): {"error":{"code":"accessDenied","message":"Access denied"}}'),
      ),
      true,
    );
    assert.equal(isGraphAccessDeniedError(new Error("Graph API error (404): itemNotFound")), false);
  });

  it("falls through from an env daemon token 403 to the signed-in user's own token", async () => {
    const tried: string[] = [];
    const result = await runWithSharePointTokenCandidates(
      [
        { accessToken: "env-token", source: "env" },
        { accessToken: "signed-in-user-token", source: "user", integrationId: "int-u1" },
      ],
      async (token) => {
        tried.push(token);
        if (token === "env-token") {
          throw new Error(
            'Graph API error (403): {"error":{"code":"accessDenied","message":"Access denied"}}',
          );
        }
        return "uploaded-ok";
      },
      { signedInUserHasToken: true },
    );
    assert.equal(result, "uploaded-ok");
    assert.deepEqual(tried, ["env-token", "signed-in-user-token"]);
  });

  it("throws GraphAccessTokenError prompting reconnect when all candidates return 403 and signed-in user has no token", async () => {
    await assert.rejects(
      () =>
        runWithSharePointTokenCandidates(
          [{ accessToken: "env-token", source: "env" }],
          async () => {
            throw new Error(
              'Graph API error (403): {"error":{"code":"accessDenied","message":"Access denied"}}',
            );
          },
          { signedInUserHasToken: false },
        ),
      (error: unknown) => {
        assert.ok(error instanceof GraphAccessTokenError);
        assert.equal(error.code, "M365_RECONNECT_REQUIRED");
        assert.match(error.message, /needs to be reconnected/i);
        return true;
      },
    );
  });

  it("does not retry other tokens on non-403 errors", async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        runWithSharePointTokenCandidates(
          [
            { accessToken: "tok-1", source: "env" },
            { accessToken: "tok-2", source: "user", integrationId: "u1" },
          ],
          async () => {
            calls += 1;
            throw new Error("Graph API error (500): transient failure");
          },
          { signedInUserHasToken: true },
        ),
      /500/,
    );
    assert.equal(calls, 1);
  });
});
