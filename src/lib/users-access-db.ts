import type { Prisma, Role } from "@/generated/prisma";
import { getPrisma } from "@/lib/prisma";
import { toEnterpriseRole } from "@/lib/security/rbac";
import type { UserRole } from "@/types/auth";
import { isUserRole } from "@/types/auth";
import type {
  CreateUserInput,
  StandardBioUserRecord,
  UpdateUserInput,
  UserStatus,
} from "@/types/user-access";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  accessRole: string | null;
  azureOid: string | null;
  isActive: boolean;
  status: string;
  legacyNumericId: number | null;
  userCode: string | null;
  businessFunction: string | null;
  team: string | null;
  license: string | null;
  ownershipScope: string | null;
  ownedCompanyIds: Prisma.JsonValue | null;
  lastActiveAt: Date | null;
  createdAt: Date;
};

function asUserRole(value: string | null | undefined): UserRole | null {
  if (!value) return null;
  return isUserRole(value) ? value : null;
}

function statusFromRow(row: UserRow): UserStatus {
  const status = row.status as UserStatus;
  if (
    status === "active" ||
    status === "disabled" ||
    status === "inactive" ||
    status === "archived"
  ) {
    return status;
  }
  return row.isActive ? "active" : "disabled";
}

function ownedCompanyIdsFromJson(value: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

function toRecord(row: UserRow): StandardBioUserRecord {
  return {
    id: row.legacyNumericId ?? 0,
    userId: row.userCode ?? `SB-USER-${row.id.slice(-3).toUpperCase()}`,
    displayName: row.name?.trim() || row.email,
    email: row.email,
    role: asUserRole(row.accessRole),
    businessFunction: (row.businessFunction as StandardBioUserRecord["businessFunction"]) ?? null,
    team: (row.team as StandardBioUserRecord["team"]) ?? "Commercial",
    license: (row.license as StandardBioUserRecord["license"]) ?? "SmartCRM Standard",
    status: statusFromRow(row),
    ownershipScope: (row.ownershipScope as StandardBioUserRecord["ownershipScope"]) ?? "none",
    ownedCompanyIds: ownedCompanyIdsFromJson(row.ownedCompanyIds),
    lastActiveAt: row.lastActiveAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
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

function accessFieldsFromInput(input: {
  role?: UserRole | null;
  status?: UserStatus;
}): {
  role: Role;
  accessRole: string | null;
  isActive: boolean;
  status: string;
} {
  const accessRole = input.role ?? null;
  const status = input.status ?? "active";
  return {
    role: accessRole ? toEnterpriseRole(accessRole) : "REP",
    accessRole,
    isActive: status === "active",
    status,
  };
}

export async function readUsers(): Promise<StandardBioUserRecord[]> {
  const prisma = getPrisma();
  const rows = await prisma.user.findMany({ orderBy: { name: "asc" } });
  return rows.map((row) => toRecord(row as UserRow)).sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );
}

export async function readUserById(id: number): Promise<StandardBioUserRecord | null> {
  const prisma = getPrisma();
  const row = await prisma.user.findFirst({ where: { legacyNumericId: id } });
  return row ? toRecord(row as UserRow) : null;
}

export async function readUserByEmail(email: string): Promise<StandardBioUserRecord | null> {
  const prisma = getPrisma();
  const row = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
  });
  return row ? toRecord(row as UserRow) : null;
}

export async function createUser(input: CreateUserInput): Promise<StandardBioUserRecord> {
  const prisma = getPrisma();
  const email = input.email.trim().toLowerCase();
  const access = accessFieldsFromInput({ role: input.role ?? null });
  const legacyNumericId = await nextLegacyNumericId();
  const userCode = await nextUserCode();
  const now = new Date();

  const row = await prisma.user.create({
    data: {
      email,
      name: input.displayName.trim(),
      role: access.role,
      accessRole: access.accessRole,
      isActive: access.isActive,
      status: access.status,
      legacyNumericId,
      userCode,
      businessFunction: input.businessFunction ?? null,
      team: input.team ?? "Commercial",
      license: input.license ?? "SmartCRM Standard",
      ownershipScope: input.ownershipScope ?? "none",
      ownedCompanyIds: input.ownedCompanyIds ?? [],
      lastActiveAt: now,
    },
  });

  return toRecord(row as UserRow);
}

export async function updateUser(
  id: number,
  patch: UpdateUserInput,
): Promise<StandardBioUserRecord | null> {
  const prisma = getPrisma();
  const current = await prisma.user.findFirst({ where: { legacyNumericId: id } });
  if (!current) return null;

  const nextRole = patch.role !== undefined ? patch.role : asUserRole(current.accessRole);
  const nextStatus = patch.status ?? statusFromRow(current as UserRow);
  const access = accessFieldsFromInput({ role: nextRole, status: nextStatus });

  const row = await prisma.user.update({
    where: { id: current.id },
    data: {
      name: patch.displayName?.trim() ?? current.name,
      email: patch.email?.trim().toLowerCase() ?? current.email,
      role: access.role,
      accessRole: access.accessRole,
      isActive: access.isActive,
      status: access.status,
      businessFunction:
        patch.businessFunction !== undefined
          ? patch.businessFunction
          : current.businessFunction,
      team: patch.team ?? current.team,
      license: patch.license ?? current.license,
      ownershipScope: patch.ownershipScope ?? current.ownershipScope,
      ownedCompanyIds:
        patch.ownedCompanyIds !== undefined
          ? patch.ownedCompanyIds
          : (current.ownedCompanyIds ?? undefined),
      lastActiveAt: patch.lastActiveAt
        ? new Date(patch.lastActiveAt)
        : current.lastActiveAt,
    },
  });

  return toRecord(row as UserRow);
}

export async function disableUser(id: number): Promise<StandardBioUserRecord | null> {
  return updateUser(id, { status: "disabled" });
}

export async function archiveUser(id: number): Promise<StandardBioUserRecord | null> {
  return updateUser(id, { status: "archived" });
}

export async function deleteUser(id: number): Promise<boolean> {
  const prisma = getPrisma();
  const current = await prisma.user.findFirst({ where: { legacyNumericId: id } });
  if (!current) return false;
  await prisma.user.delete({ where: { id: current.id } });
  return true;
}

export function userToSharePointPerson(user: StandardBioUserRecord): {
  Id: number;
  Title: string;
  Email?: string;
} {
  return {
    Id: user.id,
    Title: user.displayName,
    Email: user.email?.trim() || undefined,
  };
}

export async function readActiveAssignableUsers(): Promise<StandardBioUserRecord[]> {
  const users = await readUsers();
  return users.filter((user) => user.status === "active");
}
