import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encryptToken } from "@/lib/encryption";
import { verifyStoredM365TokenReadable } from "@/lib/m365-client";
import {
  GraphAccessTokenError,
  resolveGraphAccessTokenWithDeps,
} from "./get-graph-access-token";

describe("resolveGraphAccessTokenWithDeps", () => {
  it("prefers MICROSOFT_GRAPH_ACCESS_TOKEN when set", async () => {
    let called = false;
    const token = await resolveGraphAccessTokenWithDeps({
      envToken: "  env-token-123  ",
      getSessionOid: async () => {
        called = true;
        return "user-1";
      },
      getActiveToken: async () => null,
    });
    assert.equal(token, "env-token-123");
    assert.equal(called, false);
  });

  it("prefers signed-in user's SharePoint-scoped integration when valid", async () => {
    const calls: Array<{ oid: string | undefined; scoped: boolean }> = [];
    const token = await resolveGraphAccessTokenWithDeps({
      getSessionOid: async () => "user-a",
      getActiveToken: async (oid, options) => {
        calls.push({ oid, scoped: Boolean(options?.requiredAnyScopes?.length) });
        if (oid === "user-a" && options?.requiredAnyScopes?.length) {
          return { accessToken: "user-a-sp-token", integrationId: "int-a" };
        }
        return null;
      },
    });
    assert.equal(token, "user-a-sp-token");
    assert.deepEqual(calls, [{ oid: "user-a", scoped: true }]);
  });

  it("falls back to any active org SharePoint integration when signed-in user token is missing or unreadable", async () => {
    const calls: Array<{ oid: string | undefined; scoped: boolean }> = [];
    const token = await resolveGraphAccessTokenWithDeps({
      getSessionOid: async () => "user-unreadable",
      getActiveToken: async (oid, options) => {
        calls.push({ oid, scoped: Boolean(options?.requiredAnyScopes?.length) });
        if (oid === undefined && options?.requiredAnyScopes?.length) {
          return { accessToken: "org-sp-token", integrationId: "int-org" };
        }
        return null;
      },
    });
    assert.equal(token, "org-sp-token");
    assert.deepEqual(calls, [
      { oid: "user-unreadable", scoped: true },
      { oid: undefined, scoped: true },
    ]);
  });

  it("throws GraphAccessTokenError with M365_RECONNECT_REQUIRED when no token exists", async () => {
    await assert.rejects(
      () =>
        resolveGraphAccessTokenWithDeps({
          getSessionOid: async () => "user-a",
          getActiveToken: async () => null,
        }),
      (error: unknown) => {
        assert.ok(error instanceof GraphAccessTokenError);
        assert.equal(error.code, "M365_RECONNECT_REQUIRED");
        assert.doesNotMatch(error.message, /MICROSOFT_GRAPH_ACCESS_TOKEN/);
        return true;
      },
    );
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

  it("requires a decryptable refresh token when the access token is expired", () => {
    const result = verifyStoredM365TokenReadable({
      accessToken: encryptToken("expired-access-token"),
      refreshToken: null,
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    assert.deepEqual(result, { ok: false, reason: "REFRESH_TOKEN_MISSING" });
  });
});
