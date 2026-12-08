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

  it("skips a 403 accessDenied candidate (e.g. b-user) and succeeds with the next org token", async () => {
    const tried: string[] = [];
    const result = await runWithSharePointTokenCandidates(
      [
        { accessToken: "b-user-token", source: "org", integrationId: "b-user" },
        { accessToken: "authorized-admin-token", source: "org", integrationId: "admin" },
      ],
      async (token) => {
        tried.push(token);
        if (token === "b-user-token") {
          throw new Error(
            'Graph API error (403): {"error":{"code":"accessDenied","message":"Access denied"}}',
          );
        }
        return "uploaded-ok";
      },
      { signedInUserHasToken: false },
    );
    assert.equal(result, "uploaded-ok");
    assert.deepEqual(tried, ["b-user-token", "authorized-admin-token"]);
  });

  it("throws GraphAccessTokenError prompting reconnect when all candidates return 403 and signed-in user has no token", async () => {
    await assert.rejects(
      () =>
        runWithSharePointTokenCandidates(
          [{ accessToken: "b-user-token", source: "org", integrationId: "b-user" }],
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
            { accessToken: "tok-1", source: "user", integrationId: "u1" },
            { accessToken: "tok-2", source: "org", integrationId: "u2" },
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
