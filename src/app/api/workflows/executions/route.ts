import { NextResponse } from "next/server";
import { readWorkflowApprovalQueue } from "@/lib/fs011-workflow-data";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/** GET /api/workflows/executions — approval queue snapshot */
export async function GET() {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const queue = await readWorkflowApprovalQueue();
  return NextResponse.json(queue);
}
