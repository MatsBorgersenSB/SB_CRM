import { updateDealResponse } from "@/lib/opportunity-deal-service";
import { requireSessionActorResponse } from "@/lib/security/session-actor";

/** Legacy alias — thin wrapper over canonical deal update (MED-02). */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { id } = await params;
  return updateDealResponse(gate.actor, request, id, {
    entityType: "Deal",
    source: "pipelines",
  });
}
