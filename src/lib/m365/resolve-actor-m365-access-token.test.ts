import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveActorM365AccessTokenWithDeps } from "@/lib/m365-client";

describe("resolveActorM365AccessTokenWithDeps", () => {
  it("returns the userId-owned token when present", async () => {
    let claimed = false;
    const result = await resolveActorM365AccessTokenWithDeps(
      { userId: "user-a", azureOid: "oid-a" },
      {
        getByUserId: async (userId) =>
          userId === "user-a"
            ? { accessToken: "tok-a", integrationId: "int-a", grantedScopes: "Mail.Read" }
            : null,
        claimOrphan: async () => {
          claimed = true;
          return null;
        },
        getStrictByOid: async () => ({ ok: false, code: "NOT_CONNECTED" }),
        ensureOwnedByActor: async () => false,
      },
    );
    assert.deepEqual(result, {
      accessToken: "tok-a",
      integrationId: "int-a",
      grantedScopes: "Mail.Read",
    });
    assert.equal(claimed, false);
  });

  it("claims an Entra-OID orphan then retries userId lookup", async () => {
    let owned = false;
    const calls: string[] = [];
    const result = await resolveActorM365AccessTokenWithDeps(
      { userId: "user-b", azureOid: "oid-b" },
      {
        getByUserId: async (userId) => {
          calls.push(`get:${userId}:${owned}`);
          if (owned && userId === "user-b") {
            return { accessToken: "tok-b", integrationId: "int-orphan" };
          }
          return null;
        },
        claimOrphan: async (input) => {
          calls.push(`claim:${input.userId}:${input.azureOid}`);
          assert.equal(input.userId, "user-b");
          assert.equal(input.azureOid, "oid-b");
          owned = true;
          return { integrationId: "int-orphan" };
        },
        getStrictByOid: async () => ({ ok: false, code: "NOT_CONNECTED" }),
        ensureOwnedByActor: async () => false,
      },
    );
    assert.deepEqual(result, { accessToken: "tok-b", integrationId: "int-orphan" });
    assert.deepEqual(calls, [
      "get:user-b:false",
      "claim:user-b:oid-b",
      "get:user-b:true",
    ]);
  });

  it("never borrows another user's integration when OID ownership cannot be ensured", async () => {
    const result = await resolveActorM365AccessTokenWithDeps(
      { userId: "user-c", azureOid: "oid-c" },
      {
        getByUserId: async () => null,
        claimOrphan: async () => null,
        getStrictByOid: async () => ({
          ok: true,
          accessToken: "stolen",
          integrationId: "int-other",
          userObjectId: "oid-c",
          grantedScopes: null,
        }),
        ensureOwnedByActor: async () => false,
      },
    );
    assert.equal(result, null);
  });

  it("returns null when session has no azureOid and no user-owned token", async () => {
    let claimCalled = false;
    const result = await resolveActorM365AccessTokenWithDeps(
      { userId: "user-d", azureOid: null },
      {
        getByUserId: async () => null,
        claimOrphan: async () => {
          claimCalled = true;
          return null;
        },
        getStrictByOid: async () => ({ ok: false, code: "NOT_CONNECTED" }),
        ensureOwnedByActor: async () => false,
      },
    );
    assert.equal(result, null);
    assert.equal(claimCalled, false);
  });
});
