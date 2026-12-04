import { NextResponse } from "next/server";
import { refreshLinkedActivity } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";

type RefreshBody = {
  force?: boolean;
};

/**
 * POST /api/calendar/links/[activityId]/refresh
 *
 * Throttled (90s TTL unless force=true) ETag-aware Outlook -> CRM refresh
 * for an already-linked Activity. Silently skips if viewer is not on the invite.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ activityId: string }> },
) {
  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      { refreshed: false, errorCode: "unauthorized", errorMessage: "Sign in with Microsoft 365." },
      { status: 401 },
    );
  }

  const { activityId } = await context.params;
  let force = false;
  try {
    const body = (await request.json().catch(() => ({}))) as RefreshBody;
    force = Boolean(body.force);
  } catch {
    force = false;
  }

  try {
    const result = await refreshLinkedActivity({
      activityId,
      userAzureOid: user.azureOid,
      force,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to refresh linked activity.";
    const status = /not found/i.test(message) ? 404 : 500;
    return NextResponse.json({ refreshed: false, errorCode: "error", errorMessage: message }, { status });
  }
}
