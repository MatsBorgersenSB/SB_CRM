import { NextResponse } from "next/server";
import { completeCalendarActivity } from "@/lib/calendar-activities-query";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

export const dynamic = "force-dynamic";

export async function PATCH(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { id } = await params;
  try {
    const activity = await completeCalendarActivity(id);
    if (!activity) {
      return NextResponse.json({ error: "Activity not found." }, { status: 404 });
    }
    return NextResponse.json(activity);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Activity could not be completed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
