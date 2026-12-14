import type { Role } from "@/generated/prisma";
import { auth } from "@/lib/auth";
import { legacyNumericIdForEmail } from "@/lib/colleague-identity";
import { getPrisma } from "@/lib/prisma";
import {
  toEnterpriseRole,
  type EnterpriseRole,
} from "@/lib/security/rbac";
import type { UserRole } from "@/types/auth";
import { isUserRole } from "@/types/auth";

export type SessionActor = {
  /** Prisma User.id (cuid) */
  userId: string;
  /** SharePoint-compatible numeric id when provisioned */
  numericId: number | null;
  email: string;
  name: string | null;
  azureOid: string | null;
  /** SharePoint-aligned access tier (UI / legacy RBAC helpers). */
  role: UserRole;
  /** DB-backed Prisma `User.role` (ADMIN | MANAGER | REP). */
  enterpriseRole: EnterpriseRole;
};

function toEnterpriseRoleFromPrisma(role: Role | null | undefined): EnterpriseRole {
  if (role === "ADMIN" || role === "MANAGER" || role === "REP") return role;
  return "REP";
}

export class SessionActorError extends Error {
  readonly status: number;

  constructor(message: string, status = 401) {
    super(message);
    this.name = "SessionActorError";
    this.status = status;
  }
}

function coerceAccessRole(
  accessRole: string | null | undefined,
  enterpriseRole: string | null | undefined,
): UserRole {
  if (accessRole && isUserRole(accessRole)) return accessRole;
  switch (enterpriseRole) {
    case "ADMIN":
      return "superuser";
    case "MANAGER":
      return "commercial";
    case "REP":
    default:
      return "engineer";
  }
}

/**
 * Optional verified actor from Auth.js session + Prisma User.
 * Never reads `x-sb-user-*` / role headers.
 */
export async function getOptionalSessionActor(): Promise<SessionActor | null> {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase() || "";
  const azureOid =
    typeof session?.azureOid === "string" ? session.azureOid.trim() : "";
  if (!email && !azureOid) return null;

  const prisma = getPrisma();
  const row = await prisma.user.findFirst({
    where: {
      OR: [
        ...(email ? [{ email }] : []),
        ...(azureOid ? [{ azureOid }] : []),
      ],
    },
  });

  if (!row) {
    // Session exists but DB row missing — fall back to session claims without trusting headers.
    const sessionRole =
      session?.user?.role && isUserRole(session.user.role)
        ? session.user.role
        : "engineer";
    if (!email) return null;
    return {
      userId: typeof session?.user?.id === "string" ? session.user.id : `email:${email}`,
      numericId: legacyNumericIdForEmail(email),
      email,
      name: session?.user?.name?.trim() || null,
      azureOid: azureOid || null,
      role: sessionRole,
      enterpriseRole: toEnterpriseRole(sessionRole),
    };
  }

  if (!row.isActive || row.status === "disabled" || row.status === "archived") {
    return null;
  }

  return {
    userId: row.id,
    numericId: row.legacyNumericId ?? legacyNumericIdForEmail(row.email),
    email: row.email,
    name: row.name,
    azureOid: row.azureOid,
    role: coerceAccessRole(row.accessRole, row.role),
    enterpriseRole: toEnterpriseRoleFromPrisma(row.role),
  };
}

/** Require a verified session actor or throw SessionActorError (401/403). */
export async function requireSessionActor(): Promise<SessionActor> {
  const actor = await getOptionalSessionActor();
  if (!actor) {
    throw new SessionActorError("Authentication required", 401);
  }
  return actor;
}

/**
 * Route-handler helper: return the actor or a 401/403 JSON response.
 * Prefer this over bare `requireSessionActor()` in `route.ts` files.
 */
export async function requireSessionActorResponse(): Promise<
  { actor: SessionActor; error?: undefined } | { actor?: undefined; error: Response }
> {
  try {
    return { actor: await requireSessionActor() };
  } catch (error) {
    if (error instanceof SessionActorError) {
      const { NextResponse } = await import("next/server");
      return {
        error: NextResponse.json({ error: error.message }, { status: error.status }),
      };
    }
    throw error;
  }
}

export function sessionActorToAuditInput(actor: SessionActor) {
  return {
    userId: actor.userId,
    userEmail: actor.email,
    userName: actor.name,
    accessRole: actor.role,
    enterpriseRole: actor.enterpriseRole,
  };
}
