import { NextResponse } from "next/server";
import { createPlannerEligibleTask } from "@/lib/m365/planner-create";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";

export const dynamic = "force-dynamic";

/**
 * POST /api/m365/planner-tasks — create a To Do / Planner-eligible task for the signed-in user.
 * Body: { title, body?, dueDate?, openUrl? }
 */
export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json(
        { error: error.message, code: "AUTH_REQUIRED" },
        { status: error.status },
      );
    }
    throw error;
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const title = String(body.title ?? "").trim();
  if (!title) {
    return NextResponse.json({ error: "title required" }, { status: 400 });
  }

  try {
    const created = await createPlannerEligibleTask({
      userId: actor.userId,
      title,
      body: typeof body.body === "string" ? body.body : undefined,
      dueDate: typeof body.dueDate === "string" ? body.dueDate : null,
      openUrl: typeof body.openUrl === "string" ? body.openUrl : null,
    });
    if (!created) {
      return NextResponse.json(
        {
          error:
            "Could not create Planner task. Sign in to Microsoft 365 and consent to Tasks.ReadWrite.",
        },
        { status: 502 },
      );
    }
    return NextResponse.json({ success: true, ...created });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Create failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
