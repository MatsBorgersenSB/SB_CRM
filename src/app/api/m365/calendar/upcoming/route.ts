import { NextResponse } from "next/server";
import { resolveRequestRole } from "@/lib/api-auth";
import { listActivities } from "@/lib/activity-store";
import {
  extractTeamsJoinUrl,
  getMailboxEventById,
  graphEventAttendees,
  graphEventEndMs,
  graphEventStartMs,
  listMailboxEventsInRange,
  type GraphCalendarEvent,
} from "@/lib/m365/calendar-events";
import { saveOutlookMeetingAsActivity } from "@/lib/m365/outlook-meeting-capture";
import { readLiveCompanies } from "@/lib/prisma-data";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";

export const dynamic = "force-dynamic";

export type UntrackedOutlookCalendarEvent = {
  id: string;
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
};

const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "yahoo.com",
  "proton.me",
  "protonmail.com",
  "standardbio.no",
]);

function normalizeDomain(raw: string | null | undefined): string {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return "";
  return value
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    ?.trim() ?? "";
}

function alreadySavedInCrm(event: GraphCalendarEvent, activities: Activity[]): boolean {
  const eventId = event.id.trim();
  const eventStart = graphEventStartMs(event);
  const eventSubject = (event.subject ?? "").trim().toLowerCase();

  return activities.some((act) => {
    if (act.TeamsEventId && act.TeamsEventId === eventId) return true;
    const actStart = Date.parse(act.ActivityDate);
    if (!Number.isFinite(actStart) || !Number.isFinite(eventStart)) return false;
    const withinTwoHours = Math.abs(actStart - eventStart) <= 2 * 60 * 60_000;
    if (!withinTwoHours) return false;
    const actSubject = (act.Subject ?? "").trim().toLowerCase();
    return Boolean(eventSubject && actSubject && actSubject === eventSubject);
  });
}

function matchCompanyForEvent(
  event: GraphCalendarEvent,
  companies: Company[],
): { companyId: string | null; companyName: string | null; contactId: string | null } {
  const attendees = graphEventAttendees(event);
  const attendeeEmails = new Set(attendees.map((a) => a.email));
  const attendeeDomains = new Set(
    attendees
      .map((a) => a.email.split("@")[1]?.toLowerCase() ?? "")
      .filter((d) => d && !PERSONAL_DOMAINS.has(d)),
  );
  const subjectLower = (event.subject ?? "").toLowerCase();

  for (const company of companies) {
    for (const contact of company.contacts) {
      const email = contact.Email?.trim().toLowerCase();
      if (email && attendeeEmails.has(email)) {
        return {
          companyId: company.CompanyID,
          companyName: company.Title,
          contactId: contact.ContactID,
        };
      }
    }
  }

  for (const company of companies) {
    const domain = normalizeDomain(company.Domain);
    if (domain && !PERSONAL_DOMAINS.has(domain) && attendeeDomains.has(domain)) {
      return { companyId: company.CompanyID, companyName: company.Title, contactId: null };
    }
  }

  for (const company of companies) {
    const name = company.Title.trim().toLowerCase();
    if (name.length >= 4 && subjectLower.includes(name)) {
      return { companyId: company.CompanyID, companyName: company.Title, contactId: null };
    }
  }

  return { companyId: null, companyName: null, contactId: null };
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
      !PERSONAL_DOMAINS.has(scope.domain) &&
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
 * Lists Outlook calendar events not yet saved as SmartCRM Activities.
 * Optional scoping: ?emails=a@b.com,c@d.com&domain=example.com&companyName=Alltec
 * Optional range:   ?startDate=ISO&endDate=ISO  (defaults to -7d .. +60d)
 */
export async function GET(request: Request) {
  const role = await resolveRequestRole(request);
  if (role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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
    const [{ connected, events }, activities, companies] = await Promise.all([
      listMailboxEventsInRange(startIso, endIso, 150),
      listActivities(),
      readLiveCompanies(),
    ]);

    if (!connected) {
      return NextResponse.json({ connected: false, events: [] });
    }

    const untracked: UntrackedOutlookCalendarEvent[] = [];
    for (const event of events) {
      const startMs = graphEventStartMs(event);
      if (!Number.isFinite(startMs)) continue;
      if (alreadySavedInCrm(event, activities)) continue;
      if (!eventMatchesScope(event, scope)) continue;

      const endMs = graphEventEndMs(event);
      const joinUrl = extractTeamsJoinUrl(event);
      const matched = matchCompanyForEvent(event, companies);

      untracked.push({
        id: event.id,
        subject: event.subject?.trim() || "Outlook meeting",
        startDate: new Date(startMs).toISOString(),
        endDate: Number.isFinite(endMs) && endMs > startMs ? new Date(endMs).toISOString() : null,
        webLink: event.webLink?.trim() || null,
        joinUrl,
        isTeams: Boolean(event.isOnlineMeeting || joinUrl),
        location: event.location?.displayName?.trim() || null,
        bodyPreview: event.bodyPreview?.trim() || null,
        attendees: graphEventAttendees(event),
        suggestedCompanyId: matched.companyId,
        suggestedCompanyName: matched.companyName,
        suggestedContactId: matched.contactId,
      });
    }

    return NextResponse.json({ connected: true, events: untracked });
  } catch (error) {
    console.error("[m365 calendar upcoming GET]", error);
    return NextResponse.json({ connected: false, events: [] });
  }
}

/**
 * POST /api/m365/calendar/upcoming
 * Saves an Outlook calendar event as a SmartCRM Activity (idempotent).
 * Body: { eventId, companyId?, contactId? }
 */
export async function POST(request: Request) {
  const role = await resolveRequestRole(request);
  if (role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      eventId?: string;
      companyId?: string;
      contactId?: string;
    };
    const eventId = body.eventId?.trim();
    if (!eventId) {
      return NextResponse.json({ error: "eventId is required." }, { status: 400 });
    }

    const event = await getMailboxEventById(eventId);
    if (!event) {
      return NextResponse.json(
        { error: "Could not find this event in your Outlook calendar." },
        { status: 404 },
      );
    }

    let companyId = body.companyId?.trim() || undefined;
    let contactId = body.contactId?.trim() || undefined;
    if (!companyId) {
      const companies = await readLiveCompanies();
      const matched = matchCompanyForEvent(event, companies);
      companyId = matched.companyId ?? undefined;
      contactId = contactId ?? matched.contactId ?? undefined;
    }

    const { activity, created } = await saveOutlookMeetingAsActivity({
      event,
      companyId,
      contactId,
    });

    return NextResponse.json({ ok: true, created, activity });
  } catch (error) {
    console.error("[m365 calendar upcoming POST]", error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Could not save meeting.",
      },
      { status: 500 },
    );
  }
}
