import "server-only";

import { getPrisma } from "@/lib/prisma";
import { activityRowSelect, rowToActivity } from "@/lib/activity-store";
import {
  findLinkedActivityByOutlookIds,
  linkOutlookEvent,
} from "@/lib/calendar-linking-service";
import {
  computeRecurrenceInstanceKey,
  getMailboxEventById,
  type GraphCalendarEvent,
} from "@/lib/m365/calendar-events";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";
import { toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import { getStrictM365AccessToken, graphRequest } from "@/lib/m365-client";
import type { Activity } from "@/types/activity";

export type OutlookMeetingSeed = {
  externalMessageId: string;
  conversationId?: string;
  subject?: string;
};

export type SavedMeetingSummary = {
  activityId: string;
  subject: string;
  startDate: string;
  activityType: string;
};

/** Strip "Accepted:" / "Godtatt:" style prefixes so the invite subject can be matched. */
function stripResponsePrefix(subject: string): string {
  return subject
    .replace(
      /^\s*(?:(?:re|fw|fwd|sv|vs)\s*:\s*)*(?:accepted|declined|tentative(?:ly accepted)?|updated invitation|updated|canceled|cancelled|invitation|godtatt|avsl[åa]tt|forel[øo]pig(?:\s+godtatt)?|oppdatert|avlyst|invitasjon)\s*:\s*/i,
      "",
    )
    .trim();
}

/**
 * Is this open Outlook mail a meeting invite / response, and which calendar event is it about?
 * Graph is the source of truth — strictly bound to the verified session user's token.
 */
export async function resolveMeetingEventForMessage(
  seed: OutlookMeetingSeed,
  request?: Request,
): Promise<{ isMeeting: boolean; event: GraphCalendarEvent | null }> {
  const messageId = toGraphRestMessageId(seed.externalMessageId);
  if (!messageId) return { isMeeting: false, event: null };

  const user = await getVerifiedSessionUser(request);
  if (!user) return { isMeeting: false, event: null };

  const token = await getStrictM365AccessToken(user.azureOid);
  if (!token.ok) return { isMeeting: false, event: null };

  let eventId: string | null = null;
  let isMeeting = false;
  try {
    const message = await graphRequest<{
      meetingMessageType?: string | null;
      event?: { id?: string } | null;
    }>(
      token.accessToken,
      `/me/messages/${encodeURIComponent(messageId)}?$select=id,subject,meetingMessageType&$expand=microsoft.graph.eventMessage/event`,
    );
    isMeeting = Boolean(message?.meetingMessageType && message.meetingMessageType !== "none");
    eventId = message?.event?.id?.trim() || null;
  } catch (error) {
    console.warn(
      "[outlook-meeting-capture] message lookup failed:",
      error instanceof Error ? error.message : error,
    );
  }

  if (!isMeeting && !eventId) return { isMeeting: false, event: null };

  if (eventId) {
    const event = await getMailboxEventById(eventId, user.azureOid).catch(() => null);
    if (event) return { isMeeting: true, event };
  }

  // Fallback: find the calendar item by exact subject in the user's mailbox around now.
  const wanted = stripResponsePrefix(seed.subject ?? "").toLowerCase();
  if (!wanted) return { isMeeting: true, event: null };
  try {
    const start = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
    const end = new Date(Date.now() + 180 * 24 * 3600_000).toISOString();
    const payload = await graphRequest<{ value?: GraphCalendarEvent[] }>(
      token.accessToken,
      `/me/calendarView?startDateTime=${encodeURIComponent(start)}&endDateTime=${encodeURIComponent(end)}` +
        `&$select=id,subject&$top=200&$orderby=start/dateTime`,
      { headers: { Prefer: 'outlook.timezone="UTC"' } },
    );
    const match = (payload.value ?? []).find(
      (row) => (row.subject ?? "").trim().toLowerCase() === wanted,
    );
    if (match?.id) {
      const event = await getMailboxEventById(match.id, user.azureOid).catch(() => null);
      if (event) return { isMeeting: true, event };
    }
  } catch (error) {
    console.warn(
      "[outlook-meeting-capture] calendar fallback failed:",
      error instanceof Error ? error.message : error,
    );
  }
  return { isMeeting: true, event: null };
}

/**
 * Indexed lookup for an already-linked Activity (zero full-table scans).
 */
export async function findSavedMeetingActivity(input: {
  userAzureOid?: string | null;
  eventId?: string | null;
  iCalUId?: string | null;
  recurrenceInstanceKey?: string | null;
  externalMessageId?: string | null;
}): Promise<Activity | null> {
  const byOutlook = await findLinkedActivityByOutlookIds({
    userAzureOid: input.userAzureOid,
    eventId: input.eventId,
    iCalUId: input.iCalUId,
    recurrenceInstanceKey: input.recurrenceInstanceKey,
  });
  if (byOutlook) return byOutlook;

  const messageId = input.externalMessageId?.trim();
  if (!messageId) return null;

  const row = await getPrisma().activity.findFirst({
    where: {
      details: {
        path: ["OutlookMessageId"],
        equals: messageId,
      },
    },
    select: activityRowSelect,
  });
  return row ? rowToActivity(row) : null;
}

export function toSavedMeetingSummary(activity: Activity): SavedMeetingSummary {
  return {
    activityId: activity.ActivityID,
    subject: activity.Subject,
    startDate: activity.ActivityDate,
    activityType: activity.ActivityType,
  };
}

/**
 * Save the meeting behind an Outlook invite/response as a SmartCRM Activity.
 * Delegates to the canonical CalendarLinkingService (idempotent, sensitivity-safe, zero unapproved contact creation).
 */
export async function saveOutlookMeetingAsActivity(input: {
  seed?: Partial<OutlookMeetingSeed>;
  event: GraphCalendarEvent;
  companyId?: string;
  contactId?: string;
  opportunityId?: string;
  projectId?: string;
  confirmConfidential?: boolean;
  userAzureOid?: string;
  userEmail?: string | null;
  userName?: string | null;
  request?: Request;
}): Promise<{ activity: Activity; created: boolean }> {
  const sessionUser =
    input.userAzureOid
      ? {
          azureOid: input.userAzureOid,
          email: input.userEmail ?? "",
          name: input.userName ?? null,
        }
      : await getVerifiedSessionUser(input.request);

  if (!sessionUser) {
    throw new Error("Sign in with Microsoft 365 to link this meeting to SmartCRM.");
  }

  const recurrenceKey = computeRecurrenceInstanceKey(input.event);
  if (recurrenceKey === null) {
    throw new Error(
      "Recurring series masters cannot be linked directly. Open a specific date occurrence in Outlook.",
    );
  }

  const result = await linkOutlookEvent({
    userAzureOid: sessionUser.azureOid,
    userEmail: sessionUser.email || null,
    userName: sessionUser.name,
    eventId: input.event.id,
    iCalUId: input.event.iCalUId,
    preFetchedEvent: input.event,
    confirmConfidential: input.confirmConfidential,
    contactIds: input.contactId ? [input.contactId] : undefined,
    companyIds: input.companyId ? [input.companyId] : undefined,
    opportunityId: input.opportunityId ?? null,
    projectId: input.projectId ?? null,
    externalMessageId: input.seed?.externalMessageId,
    conversationId: input.seed?.conversationId,
  });

  if (!result.ok) {
    throw new Error(result.message);
  }

  return { activity: result.activity, created: result.created };
}
