import { NextResponse } from "next/server";
import { inspectOutlookEvent } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import { toGraphRestMessageId } from "@/lib/m365/outlook-selection";

/**
 * GET /api/calendar/links/inspect?eventId=...&iCalUId=...&outlookHost=...
 *
 * Inspects a saved Outlook meeting strictly in the authenticated user's mailbox.
 * Never mutates CRM data and never invents contacts or companies.
 */
export async function GET(request: Request) {
  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      {
        status: "error",
        code: "unauthorized",
        message: "Sign in with Microsoft 365 to inspect this Outlook meeting.",
      },
      { status: 401 },
    );
  }

  const url = new URL(request.url);
  const rawEventId = url.searchParams.get("eventId")?.trim() || null;
  const eventId = rawEventId ? toGraphRestMessageId(rawEventId) || rawEventId : null;
  const iCalUId = url.searchParams.get("iCalUId")?.trim() || null;
  const outlookHost = url.searchParams.get("outlookHost")?.trim() || null;

  if (!eventId && !iCalUId) {
    return NextResponse.json(
      {
        status: "error",
        code: "missing_identifier",
        message: "Provide eventId or iCalUId.",
      },
      { status: 400 },
    );
  }

  try {
    const result = await inspectOutlookEvent({
      userAzureOid: user.azureOid,
      eventId,
      iCalUId,
      outlookHost,
    });
    if (result.status === "error") {
      return NextResponse.json(result, { status: result.httpStatus });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("[api/calendar/links/inspect] error:", error);
    return NextResponse.json(
      {
        status: "error",
        code: "internal_error",
        message: error instanceof Error ? error.message : "Failed to inspect Outlook meeting.",
      },
      { status: 500 },
    );
  }
}
