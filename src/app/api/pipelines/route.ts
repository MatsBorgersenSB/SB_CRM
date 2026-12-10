import { listDealsResponse } from "@/lib/opportunity-deal-service";
import { requireSessionActorResponse } from "@/lib/security/session-actor";

/** Legacy alias — thin wrapper over canonical deal list (MED-02). */
export async function GET(request: Request) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  return listDealsResponse(gate.actor, request);
}
