import type { Role } from "@/generated/prisma";
import { legacyNumericIdForEmail } from "@/lib/colleague-identity";
import { getPrisma } from "@/lib/prisma";
import { toEnterpriseRole } from "@/lib/security/rbac";
import type { UserRole } from "@/types/auth";
import { isUserRole } from "@/types/auth";

const STANDARD_BIO_DOMAINS = [
  "standard.bio",
  "standardbio.com",
  "standardbio.no",
] as const;

function envInternalDomains(): string[] {
  return (process.env.INTERNAL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@+/, "").replace(/\.+$/, ""))
    .filter(Boolean);
}

export function privilegedDomains(): string[] {
  return [...new Set<string>([...STANDARD_BIO_DOMAINS, ...envInternalDomains()])];
}

export function extractEmailDomain(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at < 0 || at === trimmed.length - 1) return "";
  return trimmed.slice(at + 1).replace(/\.+$/, "");
}

export function isInternalEmail(email: string): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  return privilegedDomains().some((d) => domain === d || domain.endsWith(`.${d}`));
}

export function accessRoleFromEnterprise(role: Role): UserRole {
  switch (role) {
    case "ADMIN":
      return "superuser";
    case "MANAGER":
      return "commercial";
    case "REP":
      // Sales reps create and maintain accounts — commercial, not engineer.
      return "commercial";
    default:
      return "engineer";
  }
}

export function coerceStoredAccessRole(
  accessRole: string | null | undefined,
  enterpriseRole: Role,
): UserRole {
  if (accessRole && isUserRole(accessRole)) return accessRole;
  return accessRoleFromEnterprise(enterpriseRole);
}

export type ProvisionedAuthUser = {
  id: string;
  legacyNumericId: number | null;
  email: string;
  name: string | null;
  azureOid: string | null;
  accessRole: UserRole;
  enterpriseRole: Role;
  isActive: boolean;
};

function isRevoked(row: { isActive: boolean; status: string }): boolean {
  return !row.isActive || row.status === "disabled" || row.status === "archived";
}

async function nextLegacyNumericId(): Promise<number> {
  const prisma = getPrisma();
  const max = await prisma.user.aggregate({ _max: { legacyNumericId: true } });
  const current = max._max.legacyNumericId ?? 0;
  return current >= 100 ? current + 1 : Math.max(current + 1, 100);
}

async function nextUserCode(): Promise<string> {
  const prisma = getPrisma();
  const rows = await prisma.user.findMany({
    where: { userCode: { not: null } },
    select: { userCode: true },
  });
  const maxSeq = rows.reduce((max, row) => {
    const match = row.userCode?.match(/SB-USER-(\d+)/);
    return match ? Math.max(max, Number.parseInt(match[1], 10)) : max;
  }, 0);
  return `SB-USER-${String(maxSeq + 1).padStart(3, "0")}`;
}

/**
 * Look up or provision a Prisma User for Entra sign-in.
 * - Revoked users → null (caller must fail closed)
 * - Existing users keep persisted roles (never auto-escalated)
 * - New internal users default to least-privilege engineer/REP
 * - First internal admin bootstrap only when no active ADMIN exists
 * - Unprovisioned external users are denied in production
 */
export async function resolveOrProvisionAuthUser(input: {
  email: string;
  name?: string | null;
  azureOid?: string | null;
}): Promise<ProvisionedAuthUser | null> {
  const email = input.email.trim().toLowerCase();
  if (!email) return null;

  const prisma = getPrisma();
  const azureOid = input.azureOid?.trim() || null;

  const existing = await prisma.user.findFirst({
    where: {
      OR: [
        { email },
        ...(azureOid ? [{ azureOid }] : []),
      ],
    },
  });

  if (existing) {
    if (isRevoked(existing)) return null;

    const inferredLegacyId =
      existing.legacyNumericId == null ? legacyNumericIdForEmail(email) : null;
    let legacyNumericIdPatch: { legacyNumericId: number } | undefined;
    if (inferredLegacyId != null) {
      const taken = await prisma.user.findFirst({
        where: { legacyNumericId: inferredLegacyId, NOT: { id: existing.id } },
        select: { id: true },
      });
      if (!taken) legacyNumericIdPatch = { legacyNumericId: inferredLegacyId };
    }

    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: {
        ...(azureOid && !existing.azureOid ? { azureOid } : {}),
        ...(input.name?.trim() && !existing.name ? { name: input.name.trim() } : {}),
        ...legacyNumericIdPatch,
        lastActiveAt: new Date(),
        email,
      },
    });

    return {
      id: updated.id,
      legacyNumericId: updated.legacyNumericId,
      email: updated.email,
      name: updated.name,
      azureOid: updated.azureOid,
      accessRole: coerceStoredAccessRole(updated.accessRole, updated.role),
      enterpriseRole: updated.role,
      isActive: updated.isActive,
    };
  }

  const internal = isInternalEmail(email);
  if (!internal && process.env.NODE_ENV === "production") {
    // External Microsoft accounts must be pre-provisioned by an admin.
    return null;
  }

  const adminCount = await prisma.user.count({
    where: { role: "ADMIN", isActive: true, status: "active" },
  });

  let accessRole: UserRole = "engineer";
  let enterpriseRole: Role = "REP";
  if (internal && adminCount === 0) {
    accessRole = "superuser";
    enterpriseRole = "ADMIN";
  }

  const created = await prisma.user.create({
    data: {
      email,
      name: input.name?.trim() || null,
      azureOid,
      role: enterpriseRole,
      accessRole,
      isActive: true,
      status: "active",
      legacyNumericId: legacyNumericIdForEmail(email) ?? (await nextLegacyNumericId()),
      userCode: await nextUserCode(),
      team: "Commercial",
      license: "SmartCRM Standard",
      ownershipScope: "none",
      ownedCompanyIds: [],
      lastActiveAt: new Date(),
    },
  });

  return {
    id: created.id,
    legacyNumericId: created.legacyNumericId,
    email: created.email,
    name: created.name,
    azureOid: created.azureOid,
    accessRole: coerceStoredAccessRole(created.accessRole, created.role),
    enterpriseRole: created.role,
    isActive: created.isActive,
  };
}

export async function loadAuthUserById(
  userId: string,
): Promise<ProvisionedAuthUser | null> {
  const prisma = getPrisma();
  const row = await prisma.user.findUnique({ where: { id: userId } });
  if (!row || isRevoked(row)) return null;
  return {
    id: row.id,
    legacyNumericId: row.legacyNumericId,
    email: row.email,
    name: row.name,
    azureOid: row.azureOid,
    accessRole: coerceStoredAccessRole(row.accessRole, row.role),
    enterpriseRole: row.role,
    isActive: row.isActive,
  };
}

/** Map a SmartCRM access tier onto the enterprise Role column without mutating callers. */
export function enterpriseRoleForAccess(accessRole: UserRole): Role {
  return toEnterpriseRole(accessRole);
}
