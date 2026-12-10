import { NextResponse } from "next/server";
import { auditOutlookReconciliation } from "@/lib/outlook-reconciliation-actions";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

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

  try {
    const audit = await auditOutlookReconciliation();
    return NextResponse.json(audit);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reconciliation audit failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
