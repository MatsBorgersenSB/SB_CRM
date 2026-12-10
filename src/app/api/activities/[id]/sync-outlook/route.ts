import { NextResponse } from "next/server";
import { refreshLinkedActivity } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * POST /api/activities/[id]/sync-outlook
 *
 * Refreshes an already-linked Activity from the authenticated user's Outlook
 * calendar via CalendarLinkingService (90s TTL unless force=true, ETag-aware).
 * Never auto-attaches unlinked activities by fuzzy matching.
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
          linked: false,
          refreshed: false,
          errorCode: "unauthorized",
          errorMessage: error.message,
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
        linked: false,
        refreshed: false,
        errorCode: "unauthorized",
        errorMessage: "Sign in with Microsoft 365 to sync Outlook meetings.",
      },
      { status: 401 },
    );
  }

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { force?: boolean };

  try {
    const result = await refreshLinkedActivity({
      activityId: id,
      userAzureOid: user.azureOid,
      force: Boolean(body.force),
    });

    const isLinked = Boolean(
      result.activity.CalendarBinding?.isLinked || result.activity.OutlookICalUid,
    );

    return NextResponse.json({
      ...result,
      linked: isLinked,
      alreadyLinked: isLinked,
      joinUrl: result.activity.TeamsJoinUrl,
      webLink: result.activity.TeamsWebLink,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to sync Outlook meeting.";
    const status = /not found/i.test(message) ? 404 : 500;
    return NextResponse.json(
      { linked: false, refreshed: false, errorCode: "error", errorMessage: message },
      { status },
    );
  }
}
