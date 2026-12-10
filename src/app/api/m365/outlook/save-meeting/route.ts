import { NextResponse } from "next/server";
import { linkOutlookEvent } from "@/lib/calendar-linking-service";
import {
  findSavedMeetingActivity,
  resolveMeetingEventForMessage,
  toSavedMeetingSummary,
} from "@/lib/m365/outlook-meeting-capture";
import { resolveM365PaneCompany } from "@/lib/m365/pane-context";
import { messageIdVariants, toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import { getPrisma } from "@/lib/prisma";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * Outlook add-in adapter for mail-based meeting invitations/responses.
 * Delegates persistence to CalendarLinkingService and no longer fails with 404
 * when a meeting has no single matched company yet.
 *
 * GET  ?externalMessageId=&subject=&conversationId=
 * POST { contactId?, contactIds?, companyId?, companyIds?, opportunityId?, projectId?, email?, confirmConfidential?, seed: { externalMessageId, conversationId, subject } }
 */
export async function GET(request: Request) {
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

  const { searchParams } = new URL(request.url);
  const rawExternalMessageId = searchParams.get("externalMessageId")?.trim() ?? "";
  const externalMessageId = toGraphRestMessageId(rawExternalMessageId);
  if (!externalMessageId) {
    return NextResponse.json({ error: "externalMessageId is required" }, { status: 400 });
  }

  try {
    const user = await getVerifiedSessionUser(request);
    const prisma = getPrisma();
    const stored = await prisma.emailMessageRecord.findFirst({
      where: { externalMessageId: { in: messageIdVariants(rawExternalMessageId) } },
      select: { id: true },
    });

    const { isMeeting, event } = await resolveMeetingEventForMessage(
      {
        externalMessageId,
        subject: searchParams.get("subject") ?? undefined,
        conversationId: searchParams.get("conversationId") ?? undefined,
      },
      request,
    );

    const saved = isMeeting
      ? await findSavedMeetingActivity({
          userAzureOid: user?.azureOid ?? null,
          eventId: event?.id,
          iCalUId: event?.iCalUId,
          externalMessageId,
        })
      : null;

    return NextResponse.json({
      mailSaved: Boolean(stored),
      isMeeting,
      eventId: event?.id ?? null,
      eventSubject: event?.subject ?? null,
      eventStart: event?.start?.dateTime ?? null,
      meeting: saved ? toSavedMeetingSummary(saved) : null,
    });
  } catch (error) {
    console.error("[m365 outlook save-meeting GET]", error);
    return NextResponse.json(
      {
        error: "Failed to check SmartCRM",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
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

  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Sign in with Microsoft 365 to save meetings to SmartCRM." },
      { status: 401 },
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      contactId?: string;
      contactIds?: string[];
      companyId?: string;
      companyIds?: string[];
      opportunityId?: string;
      projectId?: string;
      confirmConfidential?: boolean;
      email?: string;
      seed?: { externalMessageId?: string; conversationId?: string; subject?: string };
    };
    const externalMessageId = toGraphRestMessageId(body.seed?.externalMessageId);
    if (!externalMessageId) {
      return NextResponse.json(
        { error: "Open the meeting mail in Outlook and try again." },
        { status: 400 },
      );
    }

    const seed = {
      externalMessageId,
      conversationId: body.seed?.conversationId?.trim() || undefined,
      subject: body.seed?.subject?.trim() || undefined,
    };
    const { isMeeting, event } = await resolveMeetingEventForMessage(seed, request);
    if (!event) {
      return NextResponse.json(
        {
          error: isMeeting
            ? "Could not find this meeting in your Outlook calendar. Open it from your calendar and try again."
            : "This mail is not a meeting invitation or response.",
        },
        { status: 404 },
      );
    }

    // Optional single-company hint from mail pane context (no longer blocks with 404 if absent)
    let resolvedCompanyId = body.companyId?.trim() || undefined;
    let resolvedContactId = body.contactId?.trim() || undefined;
    if (!resolvedCompanyId && (body.email || body.contactId)) {
      const resolved = await resolveM365PaneCompany({
        email: body.email || undefined,
        contactId: body.contactId || undefined,
      }).catch(() => null);
      if (resolved?.company) {
        resolvedCompanyId = resolved.company.CompanyID;
      }
      if (resolved?.contact && !resolvedContactId) {
        resolvedContactId = resolved.contact.ContactID;
      }
    }

    const companyIds = [
      ...(resolvedCompanyId ? [resolvedCompanyId] : []),
      ...(Array.isArray(body.companyIds) ? body.companyIds : []),
    ];
    const contactIds = [
      ...(resolvedContactId ? [resolvedContactId] : []),
      ...(Array.isArray(body.contactIds) ? body.contactIds : []),
    ];

    const result = await linkOutlookEvent({
      userAzureOid: user.azureOid,
      userEmail: user.email || null,
      userName: user.name,
      eventId: event.id,
      iCalUId: event.iCalUId,
      preFetchedEvent: event,
      confirmConfidential: Boolean(body.confirmConfidential),
      companyIds: companyIds.length > 0 ? companyIds : undefined,
      contactIds: contactIds.length > 0 ? contactIds : undefined,
      opportunityId: body.opportunityId ?? null,
      projectId: body.projectId ?? null,
      externalMessageId: seed.externalMessageId,
      conversationId: seed.conversationId,
    });

    if (!result.ok) {
      return NextResponse.json(
        { ok: false, code: result.code, error: result.message, reconsentUrl: result.reconsentUrl },
        { status: result.httpStatus },
      );
    }

    return NextResponse.json({
      ok: true,
      created: result.created,
      mergedIntoExisting: result.mergedIntoExisting,
      meeting: toSavedMeetingSummary(result.activity),
      activity: result.activity,
    });
  } catch (error) {
    console.error("[m365 outlook save-meeting POST]", error);
    return NextResponse.json(
      {
        error: "Failed to save meeting",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
