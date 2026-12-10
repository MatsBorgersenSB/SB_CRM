import {
  deleteDealResponse,
  getDealResponse,
  updateDealResponse,
} from "@/lib/opportunity-deal-service";
import { requireSessionActorResponse } from "@/lib/security/session-actor";

/** Thin wrapper — canonical opportunity/deal service (MED-02). */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { id } = await params;
  return updateDealResponse(gate.actor, request, id, {
    entityType: "Deal",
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

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { id } = await params;
  return deleteDealResponse(gate.actor, request, id);
}
