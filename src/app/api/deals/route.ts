import {
  createDealResponse,
  listDealsResponse,
} from "@/lib/opportunity-deal-service";
import { requireSessionActorResponse } from "@/lib/security/session-actor";

/** Thin wrapper — same service as `/api/opportunities` deal path (MED-02). */
export async function GET(request: Request) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  return listDealsResponse(gate.actor, request);
}

export async function POST(request: Request) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  return createDealResponse(gate.actor, request);
}
