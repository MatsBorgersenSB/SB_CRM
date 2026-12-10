import type { Prisma } from "@/generated/prisma";
import { getPrisma, withPrismaRetry } from "@/lib/prisma";
import {
  getOptionalSessionActor,
  sessionActorToAuditInput,
  type SessionActor,
} from "@/lib/security/session-actor";
import type { UserRole } from "@/types/auth";

export type AuditAction =
  | "DEAL_UPDATED"
  | "STAGE_CHANGED"
  | "DEAL_CREATED"
  | "DEAL_DELETED"
  | "COMPANY_CREATED"
  | "COMPANY_OWNER_CHANGED"
  | "COMPANY_DELETED"
  | "CONTACT_CREATED"
  | "CONTACT_DELETED"
  | "EXPORT_DATA"
  | "WORKFLOW_APPROVED"
  | "WORKFLOW_DISMISSED"
  | "AI_DRAFT_GENERATED"
  | "MEETING_ANALYZED"
  | "DEAL_INSIGHTS_VIEWED"
  | "ANALYTICS_VIEWED"
  | "ANALYTICS_REPORT_EXPORTED"
  | "NOTIFICATION_CREATED"
  | "WEBHOOK_DISPATCHED"
  | "USER_CREATED"
  | "USER_UPDATED"
  | (string & {});

export type LogAuditEventInput = {
  userId: string;
  userEmail: string;
  userName?: string | null;
  /** Existing SmartCRM access tier — recorded in metadata only; never overwrites User.role */
  accessRole?: UserRole;
  action: AuditAction;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
};

/**
 * Ensure a FS-013 User row exists for audit FK, then write AuditLog.
 * NEVER overwrites User.role from request/actor claims.
 * Never throws to callers for logging failures — logs a warning instead.
 */
export async function logAuditEvent(input: LogAuditEventInput): Promise<void> {
  try {
    await withPrismaRetry(async (prisma) => {
      const email = input.userEmail.trim().toLowerCase();
      const createData: Prisma.UserCreateInput = {
        email,
        name: input.userName ?? null,
        role: "REP",
        accessRole: "engineer",
        isActive: true,
        status: "active",
      };
      if (
        input.userId &&
        !input.userId.startsWith("email:") &&
        input.userId !== "anonymous"
      ) {
        createData.id = input.userId;
      }

      const user = await prisma.user.upsert({
        where: { email },
        create: createData,
        update: {
          ...(input.userName != null ? { name: input.userName } : {}),
          // Intentionally do NOT update role / accessRole from audit traffic.
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: user.id,
          userEmail: email,
          action: input.action,
          entityType: input.entityType,
          entityId: input.entityId,
          metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
          ipAddress: input.ipAddress ?? null,
        },
      });
    });
  } catch (error) {
    console.warn(
      "[audit] Failed to write audit log:",
      error instanceof Error ? error.message : error,
    );
  }
}

export function clientIpFromRequest(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip");
}

/**
 * Resolve actor identity strictly from Auth.js + Prisma User.
 * Request headers are ignored (spoofable). `role` argument is unused and kept
 * only for call-site compatibility during the Wave 2A migration.
 */
export async function resolveAuditActor(
  _request?: Request,
  _role?: UserRole,
): Promise<Pick<LogAuditEventInput, "userId" | "userEmail" | "userName" | "accessRole">> {
  const actor = await getOptionalSessionActor();
  if (actor) {
    return sessionActorToAuditInput(actor);
  }

  // Fail soft for audit-only paths: never invent elevated identity from headers.
  return {
    userId: "anonymous",
    userEmail: "anonymous@smartcrm.local",
    userName: null,
    accessRole: "engineer",
  };
}

export async function resolveAuditActorOrThrow(): Promise<SessionActor> {
  const actor = await getOptionalSessionActor();
  if (!actor) {
    throw new Error("Authentication required");
  }
  return actor;
}

/** Direct Prisma accessor for tests / admin readers. */
export async function listRecentAuditLogs(limit = 50) {
  const prisma = getPrisma();
  return prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { user: { select: { id: true, email: true, role: true, name: true } } },
  });
}
