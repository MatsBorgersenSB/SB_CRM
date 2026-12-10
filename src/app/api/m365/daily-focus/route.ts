import { NextResponse } from "next/server";
import { buildM365DailyFocus, loadM365DataContext } from "@/lib/m365";
import { m365Error, m365Json } from "@/lib/m365/api-response";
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
    const ctx = await loadM365DataContext();
    return m365Json(buildM365DailyFocus(ctx));
  } catch {
    return m365Error("Failed to build daily focus intelligence", 500);
  }
}
