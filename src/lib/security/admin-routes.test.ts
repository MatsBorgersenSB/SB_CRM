import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveAuthSecret } from "@/lib/auth-env";
import { isDbAdminActor } from "./require-admin";
import type { SessionActor } from "./session-actor";

function actor(partial: Partial<SessionActor> & Pick<SessionActor, "enterpriseRole">): SessionActor {
  return {
    userId: partial.userId ?? "user_1",
    numericId: partial.numericId ?? null,
    email: partial.email ?? "admin@standard.bio",
    name: partial.name ?? "Admin",
    azureOid: partial.azureOid ?? null,
    role: partial.role ?? "superuser",
    enterpriseRole: partial.enterpriseRole,
  };
}

describe("isDbAdminActor", () => {
  it("allows only Prisma enterpriseRole ADMIN", () => {
    assert.equal(isDbAdminActor(actor({ enterpriseRole: "ADMIN" })), true);
    assert.equal(isDbAdminActor(actor({ enterpriseRole: "MANAGER", role: "commercial" })), false);
    assert.equal(isDbAdminActor(actor({ enterpriseRole: "REP", role: "engineer" })), false);
  });

  it("does not treat access-tier superuser alone as ADMIN without enterpriseRole", () => {
    assert.equal(
      isDbAdminActor(actor({ enterpriseRole: "REP", role: "superuser" })),
      false,
    );
  });
});

describe("resolveAuthSecret", () => {
  it("throws in production when AUTH_SECRET / NEXTAUTH_SECRET are unset", () => {
    const env = process.env as Record<string, string | undefined>;
    const savedNex = env.NEXTAUTH_SECRET;
    const savedAuth = env.AUTH_SECRET;
    const savedNode = env.NODE_ENV;
    delete env.NEXTAUTH_SECRET;
    delete env.AUTH_SECRET;
    try {
      env.NODE_ENV = "production";
      assert.throws(() => resolveAuthSecret(), /AUTH_SECRET or NEXTAUTH_SECRET/);
    } finally {
      if (savedNex === undefined) delete env.NEXTAUTH_SECRET;
      else env.NEXTAUTH_SECRET = savedNex;
      if (savedAuth === undefined) delete env.AUTH_SECRET;
      else env.AUTH_SECRET = savedAuth;
      env.NODE_ENV = savedNode;
    }
  });

  it("uses the local-dev secret outside production when unset", () => {
    const env = process.env as Record<string, string | undefined>;
    const savedNex = env.NEXTAUTH_SECRET;
    const savedAuth = env.AUTH_SECRET;
    const savedNode = env.NODE_ENV;
    delete env.NEXTAUTH_SECRET;
    delete env.AUTH_SECRET;
    try {
      env.NODE_ENV = "development";
      assert.equal(resolveAuthSecret(), "smartcrm-local-dev-secret");
    } finally {
      if (savedNex === undefined) delete env.NEXTAUTH_SECRET;
      else env.NEXTAUTH_SECRET = savedNex;
      if (savedAuth === undefined) delete env.AUTH_SECRET;
      else env.AUTH_SECRET = savedAuth;
      env.NODE_ENV = savedNode;
    }
  });
});
