import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getAzureAdTenantId,
  isMultiTenantAlias,
} from "@/lib/auth-env";
import {
  buildTeamsSsoVerifyOptions,
  getCachedTenantJwks,
  resolveTeamsSsoConfig,
  resolveTeamsSsoUser,
  validateTeamsSsoClaims,
  type TeamsUserLookup,
  type TeamsUserRow,
} from "./teams-sso-server";

const SAMPLE_TENANT_A = "11111111-1111-1111-1111-111111111111";
const SAMPLE_TENANT_B = "22222222-2222-2222-2222-222222222222";
const SAMPLE_CLIENT_ID = "33333333-3333-3333-3333-333333333333";

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
) {
  const env = process.env as Record<string, string | undefined>;
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    saved[key] = env[key];
    if (overrides[key] === undefined) {
      delete env[key];
    } else {
      env[key] = overrides[key];
    }
  }
  const restore = () => {
    for (const key of Object.keys(overrides)) {
      if (saved[key] === undefined) delete env[key];
      else env[key] = saved[key];
    }
  };
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).finally(restore);
    }
    restore();
  } catch (err) {
    restore();
    throw err;
  }
}

function makeLookup(rows: TeamsUserRow[]): {
  lookup: TeamsUserLookup;
  touched: Array<{ id: string; azureOidToBind?: string }>;
} {
  const touched: Array<{ id: string; azureOidToBind?: string }> = [];
  return {
    touched,
    lookup: {
      async findByAzureOid(azureOid) {
        return rows.find((r) => r.azureOid === azureOid) ?? null;
      },
      async findByEmail(email) {
        return rows.find((r) => r.email === email) ?? null;
      },
      async touchUser(id, azureOidToBind) {
        touched.push({ id, azureOidToBind });
      },
    },
  };
}

describe("CRIT-06 Teams SSO JWKS & tenant pinning", () => {
  it("identifies multi-tenant aliases and rejects them in production getAzureAdTenantId()", () => {
    assert.equal(isMultiTenantAlias("organizations"), true);
    assert.equal(isMultiTenantAlias("common"), true);
    assert.equal(isMultiTenantAlias("consumers"), true);
    assert.equal(isMultiTenantAlias(SAMPLE_TENANT_A), false);

    withEnv(
      {
        NODE_ENV: "production",
        AZURE_AD_TENANT_ID: "organizations",
        AZURE_TENANT_ID: undefined,
        AUTH_MICROSOFT_ENTRA_ID_TENANT_ID: undefined,
        SMARTCRM_AZURE_TENANT_ID: undefined,
      },
      () => {
        assert.throws(() => getAzureAdTenantId(), /single-tenant/);
      },
    );
  });

  it("resolveTeamsSsoConfig() fails closed when tenant is unset, multi-tenant, or non-GUID", () => {
    for (const badTenant of [undefined, "organizations", "common", "consumers", "not-a-guid"]) {
      withEnv(
        {
          AZURE_AD_CLIENT_ID: SAMPLE_CLIENT_ID,
          AZURE_AD_TENANT_ID: badTenant,
          AZURE_TENANT_ID: undefined,
          AUTH_MICROSOFT_ENTRA_ID_TENANT_ID: undefined,
          SMARTCRM_AZURE_TENANT_ID: undefined,
        },
        () => {
          assert.equal(resolveTeamsSsoConfig(), null);
        },
      );
    }

    withEnv(
      {
        AZURE_AD_CLIENT_ID: SAMPLE_CLIENT_ID,
        AZURE_AD_TENANT_ID: SAMPLE_TENANT_A,
      },
      () => {
        assert.deepEqual(resolveTeamsSsoConfig(), {
          clientId: SAMPLE_CLIENT_ID,
          tenantId: SAMPLE_TENANT_A,
        });
      },
    );
  });

  it("caches createRemoteJWKSet() at module scope per tenant and rejects multi-tenant aliases", () => {
    const first = getCachedTenantJwks(SAMPLE_TENANT_A);
    const second = getCachedTenantJwks(SAMPLE_TENANT_A.toUpperCase());
    const other = getCachedTenantJwks(SAMPLE_TENANT_B);

    assert.equal(first, second);
    assert.notEqual(first, other);
    assert.throws(() => getCachedTenantJwks("organizations"), /single-tenant/);
    assert.throws(() => getCachedTenantJwks("common"), /single-tenant/);
  });

  it("always enforces explicit single-tenant issuer and Application ID URI audiences", () => {
    withEnv({ AZURE_AD_APP_ID_URI: `api://custom.example/${SAMPLE_CLIENT_ID}` }, () => {
      const opts = buildTeamsSsoVerifyOptions(SAMPLE_CLIENT_ID, SAMPLE_TENANT_A);
      assert.deepEqual(opts.issuer, [
        `https://login.microsoftonline.com/${SAMPLE_TENANT_A}/v2.0`,
        `https://sts.windows.net/${SAMPLE_TENANT_A}/`,
      ]);
      assert.equal(opts.audience.includes(SAMPLE_CLIENT_ID), true);
      assert.equal(opts.audience.includes(`api://${SAMPLE_CLIENT_ID}`), true);
      assert.equal(
        opts.audience.includes(`api://custom.example/${SAMPLE_CLIENT_ID}`),
        true,
      );
    });
  });

  it("validates tid, oid, access_as_user scope, and xms_edov email verification", () => {
    const ok = validateTeamsSsoClaims(
      {
        tid: SAMPLE_TENANT_A,
        oid: "oid-123",
        scp: "openid access_as_user profile",
        preferred_username: "Alice@Standard.Bio",
        name: "Alice",
      },
      SAMPLE_TENANT_A,
    );
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.claims.azureOid, "oid-123");
      assert.equal(ok.claims.verifiedEmail, "alice@standard.bio");
    }

    const wrongTid = validateTeamsSsoClaims(
      { tid: SAMPLE_TENANT_B, oid: "oid-123", scp: "access_as_user" },
      SAMPLE_TENANT_A,
    );
    assert.equal(wrongTid.ok, false);

    const missingOid = validateTeamsSsoClaims(
      { tid: SAMPLE_TENANT_A, sub: "pairwise-sub", scp: "access_as_user" },
      SAMPLE_TENANT_A,
    );
    assert.equal(missingOid.ok, false);

    const missingScope = validateTeamsSsoClaims(
      { tid: SAMPLE_TENANT_A, oid: "oid-123", scp: "User.Read" },
      SAMPLE_TENANT_A,
    );
    assert.equal(missingScope.ok, false);
    if (!missingScope.ok) assert.equal(missingScope.status, 403);

    const unverifiedEmail = validateTeamsSsoClaims(
      {
        tid: SAMPLE_TENANT_A,
        oid: "oid-123",
        scp: "access_as_user",
        preferred_username: "spoof@standard.bio",
        xms_edov: 0,
      },
      SAMPLE_TENANT_A,
    );
    assert.equal(unverifiedEmail.ok, true);
    if (unverifiedEmail.ok) {
      assert.equal(unverifiedEmail.claims.verifiedEmail, null);
    }
  });

  it("resolves role strictly from active Prisma User and rejects inactive/unprovisioned accounts", async () => {
    const { lookup, touched } = makeLookup([
      {
        id: "u_eng",
        legacyNumericId: 101,
        email: "intern@standard.bio",
        name: "Intern",
        azureOid: "oid-intern",
        role: "REP",
        accessRole: "engineer",
        isActive: true,
        status: "active",
      },
      {
        id: "u_disabled",
        legacyNumericId: 102,
        email: "former@standard.bio",
        name: "Former",
        azureOid: "oid-former",
        role: "ADMIN",
        accessRole: "superuser",
        isActive: false,
        status: "disabled",
      },
      {
        id: "u_unbound",
        legacyNumericId: 103,
        email: "unbound@standard.bio",
        name: "Unbound",
        azureOid: null,
        role: "MANAGER",
        accessRole: "commercial",
        isActive: true,
        status: "active",
      },
    ]);

    // Internal @standard.bio email MUST keep persisted "engineer" role, NOT escalate to "superuser".
    const eng = await resolveTeamsSsoUser(
      {
        azureOid: "oid-intern",
        azureTenantId: SAMPLE_TENANT_A,
        verifiedEmail: "intern@standard.bio",
        name: "Intern",
      },
      lookup,
    );
    assert.equal(eng.ok, true);
    if (eng.ok) {
      assert.equal(eng.user.accessRole, "engineer");
      assert.equal(eng.user.id, "u_eng");
    }

    // Disabled / inactive user must be rejected even with ADMIN role.
    const disabled = await resolveTeamsSsoUser(
      {
        azureOid: "oid-former",
        azureTenantId: SAMPLE_TENANT_A,
        verifiedEmail: "former@standard.bio",
        name: "Former",
      },
      lookup,
    );
    assert.equal(disabled.ok, false);
    if (!disabled.ok) assert.equal(disabled.status, 403);

    // Unprovisioned account must be rejected.
    const unknown = await resolveTeamsSsoUser(
      {
        azureOid: "oid-stranger",
        azureTenantId: SAMPLE_TENANT_A,
        verifiedEmail: "stranger@standard.bio",
        name: "Stranger",
      },
      lookup,
    );
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.status, 403);

    // Email collision with a DIFFERENT azureOid must be rejected.
    const conflict = await resolveTeamsSsoUser(
      {
        azureOid: "oid-attacker",
        azureTenantId: SAMPLE_TENANT_A,
        verifiedEmail: "intern@standard.bio",
        name: "Attacker",
      },
      lookup,
    );
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.status, 403);

    // Verified email matching an active user without azureOid binds azureOid and preserves role.
    const bound = await resolveTeamsSsoUser(
      {
        azureOid: "oid-unbound-new",
        azureTenantId: SAMPLE_TENANT_A,
        verifiedEmail: "unbound@standard.bio",
        name: "Unbound",
      },
      lookup,
    );
    assert.equal(bound.ok, true);
    if (bound.ok) {
      assert.equal(bound.user.accessRole, "commercial");
    }
    assert.equal(
      touched.some((t) => t.id === "u_unbound" && t.azureOidToBind === "oid-unbound-new"),
      true,
    );
  });
});
