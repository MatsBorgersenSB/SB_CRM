import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hashM365OAuthState,
  issueM365OAuthState,
  verifyAndConsumeM365OAuthState,
  verifyGraphMeMatchesActor,
  type M365OAuthConsumeStatus,
  type M365OAuthStateStore,
} from "./oauth-state";

type Row = {
  stateHash: string;
  userId: string;
  azureOid: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
};

function memoryStore(): M365OAuthStateStore & { rows: Row[] } {
  const rows: Row[] = [];
  return {
    rows,
    async create(input) {
      rows.push({ ...input, consumedAt: null });
    },
    async consume(input): Promise<M365OAuthConsumeStatus> {
      const row = rows.find((entry) => entry.stateHash === input.stateHash);
      if (!row) return "not_found";
      if (row.userId !== input.userId || row.azureOid !== input.azureOid) return "mismatch";
      if (row.consumedAt) return "already_consumed";
      if (row.expiresAt <= input.now) return "expired";
      row.consumedAt = input.now;
      return "consumed";
    },
  };
}

const actorA = { userId: "user-a", azureOid: "OID-A", email: "a@standard.bio" };
const actorB = { userId: "user-b", azureOid: "oid-b", email: "b@standard.bio" };

describe("MED-06 M365 OAuth state binding", () => {
  it("issues a state that only the initiating user can consume once", async () => {
    const store = memoryStore();
    const now = new Date("2026-12-10T09:00:00.000Z");
    const { state } = await issueM365OAuthState(actorA, { store, now });

    const first = await verifyAndConsumeM365OAuthState({
      state,
      cookieState: state,
      actor: actorA,
      store,
      now: new Date(now.getTime() + 1000),
    });
    assert.equal(first.ok, true);

    const replay = await verifyAndConsumeM365OAuthState({
      state,
      cookieState: state,
      actor: actorA,
      store,
      now: new Date(now.getTime() + 2000),
    });
    assert.equal(replay.ok, false);
    if (!replay.ok) {
      assert.equal(replay.reason, "already_consumed");
      assert.equal(replay.status, 400);
    }
  });

  it("rejects a callback when the session user does not match the state initiator", async () => {
    const store = memoryStore();
    const { state } = await issueM365OAuthState(actorA, { store });

    const result = await verifyAndConsumeM365OAuthState({
      state,
      cookieState: state,
      actor: actorB,
      store,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 403);
      assert.equal(result.reason, "actor_mismatch");
    }
    assert.equal(store.rows[0]?.consumedAt, null);
  });

  it("rejects a callback when the cookie does not match the query state", async () => {
    const store = memoryStore();
    const issued = await issueM365OAuthState(actorA, { store });
    const other = await issueM365OAuthState(actorA, { store });

    const result = await verifyAndConsumeM365OAuthState({
      state: issued.state,
      cookieState: other.state,
      actor: actorA,
      store,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "cookie_mismatch");
  });

  it("rejects an expired state", async () => {
    const store = memoryStore();
    const now = new Date("2026-12-10T09:00:00.000Z");
    const { state } = await issueM365OAuthState(actorA, { store, now, ttlMs: 1000 });

    const result = await verifyAndConsumeM365OAuthState({
      state,
      cookieState: state,
      actor: actorA,
      store,
      now: new Date(now.getTime() + 5000),
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "expired");
  });

  it("stores only a hash of the state token", async () => {
    const store = memoryStore();
    const { state } = await issueM365OAuthState(actorA, { store });
    assert.equal(store.rows[0]?.stateHash, hashM365OAuthState(state));
    assert.notEqual(store.rows[0]?.stateHash, state);
  });
});

describe("verifyGraphMeMatchesActor", () => {
  it("accepts Graph /me when oid matches the session", () => {
    const result = verifyGraphMeMatchesActor(
      { id: "oid-a", mail: "someone-else@contoso.com" },
      { azureOid: "OID-A", email: "a@standard.bio" },
    );
    assert.deepEqual(result, { ok: true });
  });

  it("rejects Graph /me when oid does not match the session", () => {
    const result = verifyGraphMeMatchesActor(
      { id: "oid-b", mail: "a@standard.bio" },
      { azureOid: "oid-a", email: "a@standard.bio" },
    );
    assert.equal(result.ok, false);
  });

  it("falls back to email match only when the session has no azureOid", () => {
    const ok = verifyGraphMeMatchesActor(
      { id: "new-oid", userPrincipalName: "A@standard.bio" },
      { azureOid: null, email: "a@standard.bio" },
    );
    assert.deepEqual(ok, { ok: true });

    const mismatch = verifyGraphMeMatchesActor(
      { id: "new-oid", mail: "other@contoso.com" },
      { azureOid: null, email: "a@standard.bio" },
    );
    assert.equal(mismatch.ok, false);
  });
});
