import { NextResponse } from "next/server";
import { linkOutlookEvent } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import { toGraphRestMessageId } from "@/lib/m365/outlook-selection";

type LinkBody = {
  eventId?: string;
  iCalUId?: string;
  confirmConfidential?: boolean;
  contactIds?: string[];
  companyIds?: string[];
  opportunityId?: string | null;
  projectId?: string | null;
  outlookHost?: string | null;
  externalMessageId?: string | null;
  conversationId?: string | null;
};

/**
 * POST /api/calendar/links
 *
 * Explicitly opt-in link a saved Outlook meeting to a shared SmartCRM Activity.
 * Idempotent across colleagues via (outlookICalUid, outlookRecurrenceInstanceKey).
 */
export async function POST(request: Request) {
  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      { ok: false, code: "unauthorized", message: "Sign in with Microsoft 365 to link meetings." },
      { status: 401 },
    );
  }

  let body: LinkBody;
  try {
    body = (await request.json()) as LinkBody;
  } catch {
    return NextResponse.json(
      { ok: false, code: "invalid_json", message: "Invalid JSON payload." },
      { status: 400 },
    );
  }

  const rawEventId = body.eventId?.trim() || null;
  const eventId = rawEventId ? toGraphRestMessageId(rawEventId) || rawEventId : null;
  const iCalUId = body.iCalUId?.trim() || null;

  if (!eventId && !iCalUId) {
    return NextResponse.json(
      { ok: false, code: "missing_identifier", message: "Provide eventId or iCalUId." },
      { status: 400 },
    );
  }

  try {
    const result = await linkOutlookEvent({
      userAzureOid: user.azureOid,
      userEmail: user.email || null,
      userName: user.name,
      eventId,
      iCalUId,
      confirmConfidential: Boolean(body.confirmConfidential),
      contactIds: Array.isArray(body.contactIds)
        ? body.contactIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        : undefined,
      companyIds: Array.isArray(body.companyIds)
        ? body.companyIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        : undefined,
      opportunityId:
        typeof body.opportunityId === "string" ? body.opportunityId.trim() || null : null,
      projectId: typeof body.projectId === "string" ? body.projectId.trim() || null : null,
      outlookHost: typeof body.outlookHost === "string" ? body.outlookHost.trim() || null : null,
      externalMessageId:
        typeof body.externalMessageId === "string" ? body.externalMessageId.trim() || null : null,
      conversationId:
        typeof body.conversationId === "string" ? body.conversationId.trim() || null : null,
    });

    if (!result.ok) {
      return NextResponse.json(result, { status: result.httpStatus });
    }

    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    console.error("[api/calendar/links] POST error:", error);
    return NextResponse.json(
      {
        ok: false,
        code: "internal_error",
        message: error instanceof Error ? error.message : "Failed to link Outlook meeting.",
      },
      { status: 500 },
    );
  }
}
