import { getPrisma } from "@/lib/prisma";
import { actorCanAccessResource } from "@/lib/security/rbac";
import type { SessionActor } from "@/lib/security/session-actor";
import { resolveOpportunityId } from "@/lib/meeting-intelligence-data";

/** Load opportunity ownerId (by registry id or name key) and enforce access. */
export async function requireOpportunityAccess(
  actor: SessionActor,
  opportunityKey: string,
): Promise<
  | { opportunityId: string; ownerId: string; error?: undefined }
  | { opportunityId?: undefined; ownerId?: undefined; error: { status: number; message: string } }
> {
  const opportunityId = await resolveOpportunityId(opportunityKey);
  if (!opportunityId) {
    return { error: { status: 404, message: "Opportunity not found" } };
  }

  const prisma = getPrisma();
  const row = await prisma.opportunity.findUnique({
    where: { id: opportunityId },
    select: { id: true, ownerId: true },
  });
  if (!row) {
    return { error: { status: 404, message: "Opportunity not found" } };
  }
  if (!actorCanAccessResource(actor, row.ownerId)) {
    return { error: { status: 403, message: "Forbidden" } };
  }
  return { opportunityId: row.id, ownerId: row.ownerId };
}
