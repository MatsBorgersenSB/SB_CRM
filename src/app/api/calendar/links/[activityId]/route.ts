import { NextResponse } from "next/server";
import { unlinkActivityCalendar } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";

/**
 * DELETE /api/calendar/links/[activityId]
 *
 * Unlinks a SmartCRM Activity from Outlook.
 * Keeps the Outlook calendar meeting intact and preserves all CRM notes, contacts, and links.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ activityId: string }> },
) {
  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "unauthorized", message: "Sign in with Microsoft 365." },
      { status: 401 },
    );
  }

  const { activityId } = await context.params;
  try {
    const result = await unlinkActivityCalendar({
      activityId,
      userAzureOid: user.azureOid,
      userEmail: user.email || null,
      userName: user.name,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to unlink activity.";
    const status = /not found/i.test(message) ? 404 : 500;
    return NextResponse.json({ ok: false, code: "error", message }, { status });
  }
}
