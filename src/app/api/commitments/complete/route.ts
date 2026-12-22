import { NextResponse } from "next/server";
import {
  buildCompleteCommitmentPatch,
  resolveCommitmentActivityId,
  type CompleteCommitmentMode,
  type CompleteCommitmentRequest,
} from "@/lib/complete-commitment";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
} from "@/lib/security/session-actor";
import { COPILOT_DISMISS_NOTE_MIN } from "@/lib/smartassist-copilot-dismiss-constants";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { Activity } from "@/types/activity";

function parseMode(value: unknown): CompleteCommitmentMode {
  if (value === "reschedule") return "reschedule";
  if (value === "cancel") return "cancel";
  return "complete";
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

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
  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: CompleteCommitmentRequest;
  try {
    body = (await request.json()) as CompleteCommitmentRequest;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const activityId = resolveCommitmentActivityId(body);
  if (!activityId) {
    return NextResponse.json(
      { error: "activityId or commitmentId is required." },
      { status: 400 },
    );
  }

  const mode = parseMode(body.mode);
  const nextActionDate = body.nextActionDate?.trim() ?? "";
  if (mode === "reschedule" && !isIsoDate(nextActionDate)) {
    return NextResponse.json(
      { error: "Reschedule needs a valid due date (YYYY-MM-DD)." },
      { status: 400 },
    );
  }
  const outcomeNote = body.outcomeNote?.trim() ?? "";
  if (mode === "cancel" && outcomeNote.length < COPILOT_DISMISS_NOTE_MIN) {
    return NextResponse.json(
      {
        error: `Cancel needs a short reason (at least ${COPILOT_DISMISS_NOTE_MIN} characters).`,
      },
      { status: 400 },
    );
  }

  try {
    const { activities } = getServerSharePointServices();
    const existing = (await activities.getById(activityId)) as Activity;

    if (existing.ActionStatus === "Cancelled") {
      if (mode === "cancel") {
        return NextResponse.json({ activity: existing, mode });
      }
      throw SharePointServiceError.conflict(
        "That commitment was cancelled — nothing to complete.",
      );
    }

    if (mode === "cancel" && existing.ActionStatus === "Completed") {
      throw SharePointServiceError.conflict(
        "That commitment is already done — nothing to cancel.",
      );
    }

    if (mode === "complete" && existing.ActionStatus === "Completed") {
      return NextResponse.json({ activity: existing, mode });
    }

    const actorLabel =
      actor.name?.trim() ||
      actor.email ||
      undefined;

    const patch = buildCompleteCommitmentPatch(existing, {
      mode,
      outcomeNote: body.outcomeNote,
      nextActionDate,
      actorLabel,
    });

    const updated = await activities.update(activityId, patch);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action:
        mode === "reschedule"
          ? "COMMITMENT_RESCHEDULED"
          : mode === "cancel"
            ? "COMMITMENT_CANCELLED"
            : "COMMITMENT_COMPLETED",
      entityType: "Activity",
      entityId: activityId,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        mode,
        hasOutcomeNote: Boolean(body.outcomeNote?.trim()),
        nextActionDate: mode === "reschedule" ? nextActionDate : null,
      },
    });

    return NextResponse.json({ activity: updated, mode });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
