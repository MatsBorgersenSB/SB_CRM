import {
  createPrismaOpportunityResponse,
  listPrismaOpportunitiesResponse,
} from "@/lib/opportunity-deal-service";
import { requireSessionActorResponse } from "@/lib/security/session-actor";

/**
 * Canonical opportunity API (MED-02).
 * Prisma registry + ownership RBAC + SharePoint folder provision on create.
 */
export async function POST(request: Request) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  return createPrismaOpportunityResponse(gate.actor, request);
}

export async function GET(request: Request) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  return listPrismaOpportunitiesResponse(gate.actor, request);
}
