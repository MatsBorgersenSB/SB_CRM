import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  actorCanAccessResource,
  canAccessResource,
  resolvePinnedOwnerId,
} from "./rbac";

describe("actorCanAccessResource", () => {
  it("allows ADMIN/MANAGER regardless of ownerId", () => {
    assert.equal(
      actorCanAccessResource(
        { userId: "u1", numericId: 1, role: "engineer", enterpriseRole: "ADMIN" },
        null,
      ),
      true,
    );
    assert.equal(
      actorCanAccessResource(
        { userId: "u1", numericId: 1, role: "commercial", enterpriseRole: "MANAGER" },
        "someone-else",
      ),
      true,
    );
  });

  it("matches Prisma userId or SharePoint numericId for REP", () => {
    const actor = {
      userId: "cuid_abc",
      numericId: 42,
      role: "engineer" as const,
      enterpriseRole: "REP" as const,
    };
    assert.equal(actorCanAccessResource(actor, "cuid_abc"), true);
    assert.equal(actorCanAccessResource(actor, 42), true);
    assert.equal(actorCanAccessResource(actor, "42"), true);
    assert.equal(actorCanAccessResource(actor, "other"), false);
    assert.equal(actorCanAccessResource(actor, null), false);
  });

  it("lets REP Mats reach companies owned as SharePoint id 1", () => {
    const mats = {
      userId: "mats.borgersen@standard.bio",
      numericId: 1,
      role: "engineer" as const,
      enterpriseRole: "REP" as const,
    };
    assert.equal(actorCanAccessResource(mats, "1"), true);
    assert.equal(actorCanAccessResource(mats, 1), true);
    assert.equal(actorCanAccessResource({ ...mats, numericId: null }, "1"), false);
  });
});

describe("resolvePinnedOwnerId", () => {
  it("pins REP to actor.userId and ignores client ownerId", () => {
    assert.equal(
      resolvePinnedOwnerId(
        { userId: "me", role: "engineer", enterpriseRole: "REP" },
        "attacker",
      ),
      "me",
    );
  });

  it("honours client ownerId for ADMIN/MANAGER", () => {
    assert.equal(
      resolvePinnedOwnerId(
        { userId: "me", role: "superuser", enterpriseRole: "ADMIN" },
        "colleague",
      ),
      "colleague",
    );
  });
});

describe("canAccessResource (legacy)", () => {
  it("still gates by access-tier role + id", () => {
    assert.equal(
      canAccessResource({ id: "1", role: "engineer" }, "1"),
      true,
    );
    assert.equal(
      canAccessResource({ id: "1", role: "engineer" }, "2"),
      false,
    );
  });
});
