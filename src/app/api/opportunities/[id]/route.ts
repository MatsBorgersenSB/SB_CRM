import {
  getDealResponse,
  updateDealResponse,
} from "@/lib/opportunity-deal-service";
import { requireSessionActorResponse } from "@/lib/security/session-actor";

/**
 * FS-013 — Opportunity (deal) stage / field updates via canonical service (MED-02).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { id } = await params;
  return updateDealResponse(gate.actor, request, id, {
    entityType: "Opportunity",
    trackSalesStage: true,
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { id } = await params;
  return getDealResponse(gate.actor, id);
}
