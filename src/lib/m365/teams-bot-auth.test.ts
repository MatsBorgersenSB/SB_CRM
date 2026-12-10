import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet, type JWTPayload } from "jose";
import { describe, it } from "node:test";
import {
  BOT_FRAMEWORK_ISSUER,
  extractBearerToken,
  isAllowedBotJwksUri,
  resetBotFrameworkAuthCache,
  resolveBotFrameworkJwks,
  resolveBotMicrosoftAppId,
  verifyBotFrameworkJwt,
  verifyBotServiceUrlMatch,
} from "./teams-bot-auth";

const APP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

async function signedToken(claims: JWTPayload, key: CryptoKey) {
  const builder = new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuedAt()
    .setIssuer(typeof claims.iss === "string" ? claims.iss : BOT_FRAMEWORK_ISSUER)
    .setAudience(typeof claims.aud === "string" ? claims.aud : APP_ID);
  if (typeof claims.exp !== "number") {
    builder.setExpirationTime("5m");
  }
  return builder.sign(key);
}

describe("CRIT-03 Bot Framework JWT verification", () => {
  it("accepts a token signed by Bot Framework JWKS with issuer, audience, and expiry", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "test-key";
    jwk.alg = "RS256";
    jwk.use = "sig";
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const token = await signedToken({ serviceurl: "https://smba.trafficmanager.net/emea/" }, privateKey);

    const result = await verifyBotFrameworkJwt({
      authorizationHeader: `Bearer ${token}`,
      expectedAppId: APP_ID,
      jwks,
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.payload.iss, BOT_FRAMEWORK_ISSUER);
      assert.equal(result.payload.aud, APP_ID);
      assert.equal(typeof result.payload.exp, "number");
    }
  });

  it("rejects a missing bearer, wrong audience, wrong issuer, and expired token", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "test-key";
    const jwks = createLocalJWKSet({ keys: [jwk] });

    const missing = await verifyBotFrameworkJwt({
      authorizationHeader: null,
      expectedAppId: APP_ID,
      jwks,
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.status, 401);

    const wrongAud = await verifyBotFrameworkJwt({
      authorizationHeader: `Bearer ${await signedToken({ aud: "other-app" }, privateKey)}`,
      expectedAppId: APP_ID,
      jwks,
    });
    assert.equal(wrongAud.ok, false);

    const wrongIss = await verifyBotFrameworkJwt({
      authorizationHeader: `Bearer ${await signedToken({ iss: "https://evil.example" }, privateKey)}`,
      expectedAppId: APP_ID,
      jwks,
    });
    assert.equal(wrongIss.ok, false);

    const expired = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(BOT_FRAMEWORK_ISSUER)
      .setAudience(APP_ID)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 120)
      .sign(privateKey);
    const expiredResult = await verifyBotFrameworkJwt({
      authorizationHeader: `Bearer ${expired}`,
      expectedAppId: APP_ID,
      jwks,
    });
    assert.equal(expiredResult.ok, false);
    if (!expiredResult.ok) assert.equal(expiredResult.status, 401);
  });

  it("fails closed when the Microsoft App ID is not configured", async () => {
    const result = await verifyBotFrameworkJwt({
      authorizationHeader: "Bearer abc.def.ghi",
      expectedAppId: null,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.status, 503);
  });

  it("binds activity serviceUrl to the token claim when both are present", () => {
    assert.equal(
      verifyBotServiceUrlMatch(
        { serviceurl: "https://smba.trafficmanager.net/emea/" },
        "https://smba.trafficmanager.net/emea",
      ),
      true,
    );
    assert.equal(
      verifyBotServiceUrlMatch(
        { serviceurl: "https://smba.trafficmanager.net/emea/" },
        "https://evil.example/emea",
      ),
      false,
    );
  });

  it("only trusts HTTPS Bot Framework JWKS hosts from OpenID metadata", async () => {
    assert.equal(extractBearerToken("Bearer token-value"), "token-value");
    assert.equal(extractBearerToken("Basic abc"), null);
    assert.equal(isAllowedBotJwksUri("https://login.botframework.com/v1/.well-known/keys"), true);
    assert.equal(isAllowedBotJwksUri("http://login.botframework.com/keys"), false);
    assert.equal(isAllowedBotJwksUri("https://evil.example/keys"), false);

    resetBotFrameworkAuthCache();
    await assert.rejects(
      () =>
        resolveBotFrameworkJwks({
          fetchFn: async () =>
            new Response(JSON.stringify({ jwks_uri: "https://evil.example/keys" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
        }),
      /untrusted jwks_uri/,
    );
  });

  it("resolves a dedicated bot app id before the SSO client id", () => {
    const previous = process.env.MICROSOFT_APP_ID;
    process.env.MICROSOFT_APP_ID = APP_ID;
    try {
      assert.equal(resolveBotMicrosoftAppId(), APP_ID);
    } finally {
      if (previous === undefined) delete process.env.MICROSOFT_APP_ID;
      else process.env.MICROSOFT_APP_ID = previous;
    }
  });
});
