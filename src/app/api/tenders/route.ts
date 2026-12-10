import { NextResponse } from "next/server";
import { canAccessIntelligenceCenter } from "@/lib/permissions";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { listPendingTenders } from "@/lib/tenders/queries";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  if (!canAccessIntelligenceCenter(actor.role)) {
    return NextResponse.json({ error: "Insufficient role to view tenders" }, { status: 403 });
  }

  const url = new URL(request.url);
  const takeRaw = Number(url.searchParams.get("take") ?? "");
  const take = Number.isFinite(takeRaw) && takeRaw > 0 ? Math.min(50, Math.floor(takeRaw)) : undefined;

  const tenders = await listPendingTenders({ take });
  return NextResponse.json({ tenders });
}
