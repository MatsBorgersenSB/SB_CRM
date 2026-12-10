import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { Role } from "@/generated/prisma";
import {
  getAzureAdAppIdUri,
  getAzureAdClientId,
  getPinnedAzureAdTenantId,
  isMultiTenantAlias,
} from "@/lib/auth-env";
import { coerceStoredAccessRole } from "@/lib/auth-user-provision";
import { getPrisma } from "@/lib/prisma";
import { resolvePublicAppOrigin } from "@/lib/smartcrm-origin";
import type { UserRole } from "@/types/auth";

const TENANT_GUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Module-scope JWKS cache keyed by normalized single-tenant GUID. */
const tenantJwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export type TeamsSsoConfig = {
  clientId: string;
  tenantId: string;
};

/**
 * Resolve single-tenant Teams SSO configuration.
 * Fails closed (returns null) when client ID or a pinned single-tenant GUID is missing,
 * or when tenant ID is set to "organizations" / "common" / "consumers".
 */
export function resolveTeamsSsoConfig(): TeamsSsoConfig | null {
  let clientId = "";
  try {
    clientId = getAzureAdClientId().trim();
  } catch {
    return null;
  }
  const tenantId = getPinnedAzureAdTenantId()?.trim() ?? "";

  if (
    !clientId ||
    !tenantId ||
    isMultiTenantAlias(tenantId) ||
    !TENANT_GUID_RE.test(tenantId)
  ) {
    return null;
  }

  return { clientId, tenantId: tenantId.toLowerCase() };
}

/**
 * Returns a module-scope cached `createRemoteJWKSet` instance pinned to a single Entra tenant.
 * Never falls back to `/common/discovery/v2.0/keys`.
 */
export function getCachedTenantJwks(
  tenantId: string,
): ReturnType<typeof createRemoteJWKSet> {
  const normalized = tenantId.trim().toLowerCase();
  if (
    !normalized ||
    isMultiTenantAlias(normalized) ||
    !TENANT_GUID_RE.test(normalized)
  ) {
    throw new Error(
      "Teams SSO JWKS requires a pinned single-tenant GUID (refusing multi-tenant aliases).",
    );
  }

  let cached = tenantJwksCache.get(normalized);
  if (!cached) {
    cached = createRemoteJWKSet(
      new URL(
        `https://login.microsoftonline.com/${normalized}/discovery/v2.0/keys`,
      ),
    );
    tenantJwksCache.set(normalized, cached);
  }
  return cached;
}

/** Explicit issuer & audience verification options for `jwtVerify()`. */
export function buildTeamsSsoVerifyOptions(
  clientId: string,
  tenantId: string,
): { issuer: string[]; audience: string[] } {
  const normalizedTenant = tenantId.trim().toLowerCase();
  if (
    !normalizedTenant ||
    isMultiTenantAlias(normalizedTenant) ||
    !TENANT_GUID_RE.test(normalizedTenant)
  ) {
    throw new Error(
      "Teams SSO requires an explicit single-tenant issuer GUID.",
    );
  }

  const audiences = new Set<string>([clientId, `api://${clientId}`]);
  const explicitAppIdUri = getAzureAdAppIdUri();
  if (explicitAppIdUri) {
    audiences.add(explicitAppIdUri);
  }
  try {
    const host = new URL(resolvePublicAppOrigin()).host;
    if (host) {
      audiences.add(`api://${host}/${clientId}`);
    }
  } catch {
    /* ignore invalid origin */
  }

  return {
    issuer: [
      `https://login.microsoftonline.com/${normalizedTenant}/v2.0`,
      `https://sts.windows.net/${normalizedTenant}/`,
    ],
    audience: [...audiences],
  };
}

export type VerifiedTeamsClaims = {
  azureOid: string;
  azureTenantId: string;
  verifiedEmail: string | null;
  name: string | null;
};

export type TeamsClaimsResult =
  | { ok: true; claims: VerifiedTeamsClaims }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Validate Entra Teams SSO JWT claims after cryptographic signature, issuer, and audience checks.
 * Enforces `tid === tenantId`, presence of immutable `oid`, required `access_as_user` scope,
 * and `xms_edov` verification before trusting email claims.
 */
export function validateTeamsSsoClaims(
  payload: JWTPayload,
  expectedTenantId: string,
): TeamsClaimsResult {
  const expectedTid = expectedTenantId.trim().toLowerCase();
  const tid =
    typeof payload.tid === "string" ? payload.tid.trim().toLowerCase() : "";
  if (!tid || tid !== expectedTid) {
    return {
      ok: false,
      status: 401,
      error: "Teams token tenant does not match configured Entra tenant",
    };
  }

  const oid = typeof payload.oid === "string" ? payload.oid.trim() : "";
  if (!oid) {
    return {
      ok: false,
      status: 401,
      error: "Teams token is missing required oid claim",
    };
  }

  const scopes =
    typeof payload.scp === "string"
      ? payload.scp
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  if (!scopes.includes("access_as_user")) {
    return {
      ok: false,
      status: 403,
      error: "Teams token is missing required access_as_user scope",
    };
  }

  // Entra sets xms_edov=0/false when email domain ownership is unverified.
  const edov = payload.xms_edov;
  const emailDomainVerified =
    edov !== 0 && edov !== false && edov !== "0" && edov !== "false";

  const rawEmail = String(
    payload.preferred_username || payload.upn || payload.email || "",
  )
    .trim()
    .toLowerCase();
  const verifiedEmail =
    emailDomainVerified && rawEmail && rawEmail.includes("@") ? rawEmail : null;

  const name =
    typeof payload.name === "string" && payload.name.trim()
      ? payload.name.trim()
      : null;

  return {
    ok: true,
    claims: {
      azureOid: oid,
      azureTenantId: tid,
      verifiedEmail,
      name,
    },
  };
}

/** Verify a raw Teams SSO bearer JWT against the cached single-tenant JWKS. */
export async function verifyTeamsSsoToken(
  token: string,
  config: TeamsSsoConfig,
): Promise<TeamsClaimsResult> {
  const jwks = getCachedTenantJwks(config.tenantId);
  const options = buildTeamsSsoVerifyOptions(config.clientId, config.tenantId);

  const { payload } = await jwtVerify(token, jwks, options);
  return validateTeamsSsoClaims(payload, config.tenantId);
}

export type TeamsUserRow = {
  id: string;
  legacyNumericId: number | null;
  email: string;
  name: string | null;
  azureOid: string | null;
  role: Role;
  accessRole: string | null;
  isActive: boolean;
  status: string;
};

export interface TeamsUserLookup {
  findByAzureOid(azureOid: string): Promise<TeamsUserRow | null>;
  findByEmail(email: string): Promise<TeamsUserRow | null>;
  touchUser(id: string, azureOidToBind?: string): Promise<void>;
}

const prismaTeamsUserLookup: TeamsUserLookup = {
  async findByAzureOid(azureOid: string) {
    const prisma = getPrisma();
    return prisma.user.findUnique({ where: { azureOid } });
  },
  async findByEmail(email: string) {
    const prisma = getPrisma();
    return prisma.user.findUnique({ where: { email } });
  },
  async touchUser(id: string, azureOidToBind?: string) {
    const prisma = getPrisma();
    await prisma.user.update({
      where: { id },
      data: {
        ...(azureOidToBind ? { azureOid: azureOidToBind } : {}),
        lastActiveAt: new Date(),
      },
    });
  },
};

export type ResolvedTeamsUser = {
  id: string;
  legacyNumericId: number | null;
  email: string;
  name: string;
  accessRole: UserRole;
  azureOid: string;
  azureTenantId: string;
};

export type ResolveTeamsUserResult =
  | { ok: true; user: ResolvedTeamsUser }
  | { ok: false; status: 403; error: string };

/**
 * Resolve Teams SSO user strictly from Prisma `User` (by `azureOid`, then verified email).
 * Rejects unprovisioned, inactive/disabled/archived, or conflicting-OID accounts.
 * Never assigns roles from email-domain heuristics.
 */
export async function resolveTeamsSsoUser(
  claims: VerifiedTeamsClaims,
  lookup: TeamsUserLookup = prismaTeamsUserLookup,
): Promise<ResolveTeamsUserResult> {
  let row = await lookup.findByAzureOid(claims.azureOid);
  let shouldBindOid = false;

  if (!row && claims.verifiedEmail) {
    const emailRow = await lookup.findByEmail(claims.verifiedEmail);
    if (emailRow) {
      if (emailRow.azureOid && emailRow.azureOid !== claims.azureOid) {
        return {
          ok: false,
          status: 403,
          error: "Account identity conflict — contact SmartCRM administrator",
        };
      }
      row = emailRow;
      shouldBindOid = !emailRow.azureOid;
    }
  }

  if (!row) {
    return {
      ok: false,
      status: 403,
      error: "Account is not provisioned in SmartCRM",
    };
  }

  if (!row.isActive || row.status !== "active") {
    return {
      ok: false,
      status: 403,
      error: "SmartCRM account is inactive",
    };
  }

  // Best-effort lastActiveAt & missing-OID bind (does not alter role/permissions).
  await lookup
    .touchUser(row.id, shouldBindOid ? claims.azureOid : undefined)
    .catch(() => undefined);

  const accessRole = coerceStoredAccessRole(row.accessRole, row.role);

  return {
    ok: true,
    user: {
      id: row.id,
      legacyNumericId: row.legacyNumericId,
      email: row.email,
      name: row.name?.trim() || claims.name || row.email,
      accessRole,
      azureOid: claims.azureOid,
      azureTenantId: claims.azureTenantId,
    },
  };
}
