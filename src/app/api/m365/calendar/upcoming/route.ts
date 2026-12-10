import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import { linkOutlookEvent } from "@/lib/calendar-linking-service";
import { findContactsByEmails, type IndexedContactLookupRow } from "@/lib/contact-registry";
import { isFreeMailDomain, isInternalEmail } from "@/lib/domain-rules";
import {
  computeRecurrenceInstanceKey,
  extractTeamsJoinUrl,
  graphEventAttendees,
  graphEventEndMs,
  graphEventStartMs,
  isSuggestionEligibleSensitivity,
  listMailboxEventsInRange,
  type GraphCalendarEvent,
} from "@/lib/m365/calendar-events";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import { toCompanyTrackingId, toContactTrackingId } from "@/lib/prisma-mappers";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

export const dynamic = "force-dynamic";

export type UntrackedOutlookCalendarEvent = {
  id: string;
  iCalUId: string | null;
  recurrenceInstanceKey: string;
  subject: string;
  startDate: string;
  endDate: string | null;
  webLink: string | null;
  joinUrl: string | null;
  isTeams: boolean;
  location: string | null;
  bodyPreview: string | null;
  attendees: Array<{ email: string; name: string }>;
  suggestedCompanyId: string | null;
  suggestedCompanyName: string | null;
  suggestedContactId: string | null;
  matchedContactCount: number;
  unmatchedExternalCount: number;
};

function normalizeDomain(raw: string | null | undefined): string {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return "";
  return (
    value
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      ?.trim() ?? ""
  );
}

function eventMatchesScope(
  event: GraphCalendarEvent,
  scope: {
    emails: Set<string>;
    domain: string;
    companyName: string;
  },
): boolean {
  if (scope.emails.size === 0 && !scope.domain && !scope.companyName) return true;
  const attendees = graphEventAttendees(event);
  for (const attendee of attendees) {
    if (scope.emails.has(attendee.email)) return true;
    const attendeeDomain = attendee.email.split("@")[1]?.toLowerCase() ?? "";
    if (
      scope.domain &&
      !isFreeMailDomain(scope.domain) &&
      !isInternalEmail(attendee.email) &&
      attendeeDomain === scope.domain
    ) {
      return true;
    }
  }
  const subjectLower = (event.subject ?? "").toLowerCase();
  if (scope.companyName.length >= 3 && subjectLower.includes(scope.companyName)) {
    return true;
  }
  return false;
}

/**
 * GET /api/m365/calendar/upcoming
 * Lists personal Outlook calendar events not yet linked into SmartCRM.
 * - Strictly bound to the authenticated user's M365 mailbox (zero cross-user fallback).
 * - Excludes private, personal, confidential, cancelled, draft, and seriesMaster items.
 * - Uses indexed Prisma dedupe + Contact Registry lookup (zero full-table scans).
 * - Exposes `truncated` for AD-001 filter transparency.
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

  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json({ connected: false, events: [], truncated: false });
  }

  const { searchParams } = new URL(request.url);
  const now = Date.now();
  const days = Math.min(Math.max(Number(searchParams.get("days")) || 60, 1), 180);
  const startIso =
    searchParams.get("startDate")?.trim() || new Date(now - 7 * 86_400_000).toISOString();
  const endIso =
    searchParams.get("endDate")?.trim() || new Date(now + days * 86_400_000).toISOString();

  const rawEmails = (searchParams.get("emails") ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
  const scope = {
    emails: new Set(rawEmails),
    domain: normalizeDomain(searchParams.get("domain")),
    companyName: (searchParams.get("companyName") ?? "").trim().toLowerCase(),
  };

  try {
    const { connected, events, truncated, errorCode } = await listMailboxEventsInRange(
      startIso,
      endIso,
      100,
      user.azureOid,
    );

    if (!connected) {
      return NextResponse.json({
        connected: false,
        events: [],
        truncated: false,
        errorCode: errorCode ?? "m365_not_connected",
      });
    }

    // Filter strictly by sensitivity, draft/cancelled, seriesMaster, and scope BEFORE DB lookups
    const candidateEvents: Array<{
      event: GraphCalendarEvent;
      recurrenceInstanceKey: string;
      iCalUId: string;
      externalEmails: string[];
    }> = [];

    for (const event of events) {
      if (!isSuggestionEligibleSensitivity(event.sensitivity)) continue;
      if (event.isCancelled || event.isDraft) continue;
      const recurrenceInstanceKey = computeRecurrenceInstanceKey(event);
      if (recurrenceInstanceKey === null) continue;
      const startMs = graphEventStartMs(event);
      if (!Number.isFinite(startMs)) continue;
      if (!eventMatchesScope(event, scope)) continue;

      const externalEmails = graphEventAttendees(event)
        .filter((a) => !isInternalEmail(a.email))
        .map((a) => a.email);

      candidateEvents.push({
        event,
        recurrenceInstanceKey,
        iCalUId: event.iCalUId?.trim() || event.id,
        externalEmails,
      });
    }

    if (candidateEvents.length === 0) {
      return NextResponse.json({ connected: true, events: [], truncated });
    }

    // Indexed dedupe: check user bindings + canonical (iCalUId, recurrenceKey) + legacy TeamsEventId
    const prisma = getPrisma();
    const eventIds = candidateEvents.map((c) => c.event.id);
    const iCalUIds = [...new Set(candidateEvents.map((c) => c.iCalUId))];
    const allExternalEmails = [
      ...new Set(candidateEvents.flatMap((c) => c.externalEmails)),
    ];

    const [bindings, linkedByICal, matchedContactsMap, companiesWithDomains] = await Promise.all([
      prisma.activityCalendarBinding.findMany({
        where: {
          userAzureOid: user.azureOid,
          mailboxEventId: { in: eventIds },
        },
        select: { mailboxEventId: true },
      }),
      prisma.activity.findMany({
        where: { outlookICalUid: { in: iCalUIds } },
        select: { outlookICalUid: true, outlookRecurrenceInstanceKey: true },
      }),
      findContactsByEmails(allExternalEmails),
      prisma.company.findMany({
        where: { website: { not: null } },
        select: { id: true, code: true, name: true, website: true },
      }),
    ]);

    const linkedEventIdSet = new Set(bindings.map((b) => b.mailboxEventId));
    const linkedCompositeSet = new Set(
      linkedByICal.map(
        (a) => `${a.outlookICalUid ?? ""}::${a.outlookRecurrenceInstanceKey ?? "single"}`,
      ),
    );

    const companyByDomain = new Map<string, { companyId: string; name: string }>();
    for (const comp of companiesWithDomains) {
      const dom = normalizeDomain(comp.website);
      if (dom && !isFreeMailDomain(dom)) {
        companyByDomain.set(dom, {
          companyId: comp.code?.trim() || toCompanyTrackingId(comp.id),
          name: comp.name,
        });
      }
    }

    const untracked: UntrackedOutlookCalendarEvent[] = [];
    for (const item of candidateEvents) {
      if (linkedEventIdSet.has(item.event.id)) continue;
      if (linkedCompositeSet.has(`${item.iCalUId}::${item.recurrenceInstanceKey}`)) continue;

      const startMs = graphEventStartMs(item.event);
      const endMs = graphEventEndMs(item.event);
      const joinUrl = extractTeamsJoinUrl(item.event);

      // Suggest company/contact from Contact Registry match first, then non-freemail corporate domain
      let suggestedCompanyId: string | null = null;
      let suggestedCompanyName: string | null = null;
      let suggestedContactId: string | null = null;
      let matchedContactCount = 0;

      for (const email of item.externalEmails) {
        const contact: IndexedContactLookupRow | undefined = matchedContactsMap.get(email);
        if (contact) {
          matchedContactCount += 1;
          if (!suggestedContactId) {
            suggestedContactId = toContactTrackingId(contact.id);
          }
          if (!suggestedCompanyId && contact.companyId && contact.companyName) {
            suggestedCompanyId =
              contact.companyCode?.trim() || toCompanyTrackingId(contact.companyId);
            suggestedCompanyName = contact.companyName;
          }
        }
      }

      if (!suggestedCompanyId) {
        for (const email of item.externalEmails) {
          const dom = email.split("@")[1]?.toLowerCase() ?? "";
          if (!dom || isFreeMailDomain(dom)) continue;
          const byDom = companyByDomain.get(dom);
          if (byDom) {
            suggestedCompanyId = byDom.companyId;
            suggestedCompanyName = byDom.name;
            break;
          }
        }
      }

      untracked.push({
        id: item.event.id,
        iCalUId: item.event.iCalUId?.trim() || null,
        recurrenceInstanceKey: item.recurrenceInstanceKey,
        subject: item.event.subject?.trim() || "Outlook meeting",
        startDate: new Date(startMs).toISOString(),
        endDate: Number.isFinite(endMs) && endMs > startMs ? new Date(endMs).toISOString() : null,
        webLink: item.event.webLink?.trim() || null,
        joinUrl,
        isTeams: Boolean(item.event.isOnlineMeeting || joinUrl),
        location: item.event.location?.displayName?.trim() || null,
        bodyPreview: item.event.bodyPreview?.trim() || null,
        attendees: graphEventAttendees(item.event).map((a) => ({
          email: a.email,
          name: a.name,
        })),
        suggestedCompanyId,
        suggestedCompanyName,
        suggestedContactId,
        matchedContactCount,
        unmatchedExternalCount: Math.max(0, item.externalEmails.length - matchedContactCount),
      });
    }

    return NextResponse.json({ connected: true, events: untracked, truncated });
  } catch (error) {
    console.error("[m365 calendar upcoming GET]", error);
    return NextResponse.json({ connected: false, events: [], truncated: false });
  }
}

/**
 * POST /api/m365/calendar/upcoming
 * Explicitly links an Outlook calendar event as a shared SmartCRM Activity.
 * Delegates to CalendarLinkingService.linkOutlookEvent.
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

  const user = await getVerifiedSessionUser(request);
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Sign in with Microsoft 365 to link meetings." },
      { status: 401 },
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      eventId?: string;
      companyId?: string;
      companyIds?: string[];
      contactId?: string;
      contactIds?: string[];
      opportunityId?: string;
      projectId?: string;
      confirmConfidential?: boolean;
    };
    const eventId = body.eventId?.trim();
    if (!eventId) {
      return NextResponse.json({ error: "eventId is required." }, { status: 400 });
    }

    const companyIds = [
      ...(body.companyId ? [body.companyId] : []),
      ...(Array.isArray(body.companyIds) ? body.companyIds : []),
    ];
    const contactIds = [
      ...(body.contactId ? [body.contactId] : []),
      ...(Array.isArray(body.contactIds) ? body.contactIds : []),
    ];

    const result = await linkOutlookEvent({
      userAzureOid: user.azureOid,
      userEmail: user.email || null,
      userName: user.name,
      eventId,
      confirmConfidential: Boolean(body.confirmConfidential),
      companyIds: companyIds.length > 0 ? companyIds : undefined,
      contactIds: contactIds.length > 0 ? contactIds : undefined,
      opportunityId: body.opportunityId ?? null,
      projectId: body.projectId ?? null,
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
      activity: result.activity,
    });
  } catch (error) {
    console.error("[m365 calendar upcoming POST]", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Could not link meeting.",
      },
      { status: 500 },
    );
  }
}
