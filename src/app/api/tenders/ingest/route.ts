import { NextResponse } from "next/server";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { canAccessIntelligenceCenter } from "@/lib/permissions";
import { ingestThermalTenders, parseIngestNotices } from "@/lib/tenders/ingest";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const role = actor.role;
  if (!canAccessIntelligenceCenter(role)) {
    return NextResponse.json({ error: "Insufficient role to ingest tenders" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const notices = parseIngestNotices(body);
  const summary = await ingestThermalTenders(notices);

  return NextResponse.json({
    ok: true,
    ...summary,
  });
}
