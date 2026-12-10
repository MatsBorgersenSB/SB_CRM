import { NextResponse } from "next/server";
import { scheduleActivityInOutlook } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * POST /api/activities/[id]/schedule-teams
 *
 * Writes a calendar meeting directly to the authenticated user's Microsoft 365
 * mailbox via CalendarLinkingService (two-phase transactionId idempotency).
 * Never fakes TeamsScheduled = true or falls back to a second compose window.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json(
        {
          ok: false,
          code: "unauthorized",
          error: error.message,
        },
        { status: error.status },
      );
    }
    throw error;
  }

  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      {
        ok: false,
        code: "m365_not_connected",
        error: "Sign in with Microsoft 365 to create Outlook meetings.",
        reconsentUrl: "/api/auth/signin/microsoft-entra-id?prompt=consent",
      },
      { status: 401 },
    );
  }

  const { id } = await params;
  const extra = (await request.json().catch(() => ({}))) as {
    title?: string;
    body?: string;
    isOnlineMeeting?: boolean;
  };

  try {
    const result = await scheduleActivityInOutlook({
      activityId: id,
      userAzureOid: user.azureOid,
      userEmail: user.email || null,
      userName: user.name,
      title: extra.title,
      body: extra.body,
      isOnlineMeeting: extra.isOnlineMeeting,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          code: result.code,
          error: result.message,
          reconsentUrl: result.reconsentUrl,
          activity: result.activity,
        },
        { status: result.httpStatus },
      );
    }

    return NextResponse.json({
      ok: true,
      activity: result.activity,
      createdOnGraph: !result.alreadyLinked,
      linkedExisting: result.alreadyLinked,
      eventId: result.eventId,
      joinUrl: result.joinUrl,
      webLink: result.webLink,
      openUrl: result.webLink || result.joinUrl,
      warning: result.warning,
    });
  } catch (error) {
    console.error("[api/activities/[id]/schedule-teams] error:", error);
    return NextResponse.json(
      {
        ok: false,
        code: "graph_error",
        error:
          error instanceof Error ? error.message : "Failed to create Outlook meeting.",
      },
      { status: 500 },
    );
  }
}
