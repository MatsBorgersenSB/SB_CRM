import { NextResponse } from "next/server";
import { extractMeetingInsights } from "@/lib/ai/meeting-intelligence";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
} from "@/lib/security/session-actor";

/**
 * POST /api/ai/meeting-summary
 * Body: { rawNotes, opportunityId?, entityId? }
 */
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

  try {
    const body = (await request.json()) as {
      rawNotes?: string;
      opportunityId?: string;
      entityId?: string;
    };

    const rawNotes = body.rawNotes?.trim() ?? "";
    if (!rawNotes) {
      return NextResponse.json(
        { error: "rawNotes is required" },
        { status: 400 },
      );
    }

    const insights = extractMeetingInsights(rawNotes);

    const entityId =
      body.opportunityId?.trim() ||
      body.entityId?.trim() ||
      "meeting-notes";

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "MEETING_ANALYZED",
      entityType: "Meeting",
      entityId,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        commitmentCount: insights.keyCommitments.length,
        actionItemCount: insights.actionItems.length,
        sentimentLabel: insights.sentimentLabel,
        confidenceScore: insights.confidenceScore,
      },
    });

    return NextResponse.json({ success: true, insights });
  } catch (error) {
    console.error("[ai/meeting-summary]", error);
    return NextResponse.json(
      { error: "Failed to analyze meeting notes" },
      { status: 500 },
    );
  }
}
