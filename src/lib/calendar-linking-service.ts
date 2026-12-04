import "server-only";

import crypto from "node:crypto";
import { Prisma } from "@/generated/prisma";
import { getPrisma } from "@/lib/prisma";
import {
  activityRowSelect,
  getActivity,
  resolveCompanyUuid,
  resolveContactUuid,
  rowToActivity,
  updateActivityRecord,
} from "@/lib/activity-store";
import { resolveActivityAttendeeEmails } from "@/lib/activity-attendees";
import { inferM365Targets } from "@/lib/activity-workspace";
import { findContactsByEmails, type IndexedContactLookupRow } from "@/lib/contact-registry";
import { isFreeMailDomain, isInternalEmail } from "@/lib/domain-rules";
import {
  classifyEventSensitivity,
  computeRecurrenceInstanceKey,
  extractTeamsJoinUrl,
  findMailboxEventByICalUId,
  getMailboxEventByIdWithEtag,
  graphEventAttendees,
  graphEventEndMs,
  graphEventStartMs,
  type FetchMailboxEventResult,
  type GraphCalendarEvent,
} from "@/lib/m365/calendar-events";
import {
  createTeamsCalendarEvent,
  type CreateTeamsCalendarEventErrorCode,
} from "@/lib/m365/create-teams-event";
import { hasM365Scope } from "@/lib/m365-client";
import { readLiveCompanies } from "@/lib/prisma-data";
import { toCompanyTrackingId, toContactTrackingId } from "@/lib/prisma-mappers";
import { logAuditEvent } from "@/lib/security/audit-logger";
import type {
  Activity,
  OutlookAttendeeSnapshotItem,
} from "@/types/activity";

const REFRESH_TTL_MS = 90_000;

export type InspectMatchedContact = {
  contactUuid: string;
  contactId: string; // CT-XXXXXXXX
  fullName: string;
  email: string;
  jobTitle: string | null;
  companyUuid: string | null;
  companyId: string | null; // CO-XXXXXXXX or code
  companyName: string | null;
  responseStatus: string | null;
};

export type InspectUnmatchedAttendee = {
  email: string;
  name: string;
  domain: string;
  isFreeMail: boolean;
  responseStatus: string | null;
};

export type InspectCompanyOption = {
  uuid: string;
  companyId: string;
  name: string;
  source: "derived" | "explicit";
};

export type InspectOpportunityOption = {
  id: string;
  code: string | null;
  title: string;
  companyId: string;
  companyName: string;
  stage: string;
};

export type InspectProjectOption = {
  id: string;
  name: string;
  stage: string;
};

export type InspectOutlookEventResult =
  | {
      status: "ok";
      event: {
        eventId: string;
        iCalUId: string;
        recurrenceInstanceKey: string;
        subject: string;
        startIso: string;
        endIso: string | null;
        durationMinutes: number;
        isOnlineMeeting: boolean;
        isOrganizer: boolean;
        isCancelled: boolean;
        isDraft: boolean;
        sensitivity: string;
        requiresConfidentialConfirm: boolean;
        webLink: string | null;
        joinUrl: string | null;
        location: string | null;
        organizerEmail: string | null;
        organizerName: string | null;
      };
      alreadyLinked: boolean;
      linkedActivity: Activity | null;
      matchedContacts: InspectMatchedContact[];
      unmatchedAttendees: InspectUnmatchedAttendee[];
      internalAttendees: Array<{ email: string; name: string; responseStatus: string | null }>;
      derivedCompanies: InspectCompanyOption[];
      explicitCompanies: InspectCompanyOption[];
      availableOpportunities: InspectOpportunityOption[];
      availableProjects: InspectProjectOption[];
      hasCalendarsReadWrite: boolean;
    }
  | {
      status: "blocked_private";
      sensitivity: string;
      reason: string;
    }
  | {
      status: "blocked_series_master";
      reason: string;
    }
  | {
      status: "error";
      httpStatus: number;
      code:
        | "m365_not_connected"
        | "reconsent_required"
        | "event_not_found"
        | "graph_error";
      message: string;
      reconsentUrl?: string;
    };

export type LinkOutlookEventInput = {
  userAzureOid: string;
  userEmail?: string | null;
  userName?: string | null;
  eventId?: string | null;
  iCalUId?: string | null;
  confirmConfidential?: boolean;
  contactIds?: string[];
  companyIds?: string[];
  opportunityId?: string | null;
  projectId?: string | null;
  outlookHost?: string | null;
  externalMessageId?: string | null;
  conversationId?: string | null;
  /** Optional pre-fetched Graph event (used by legacy adapters that already resolved it). */
  preFetchedEvent?: GraphCalendarEvent | null;
};

export type LinkOutlookEventResult =
  | {
      ok: true;
      created: boolean;
      mergedIntoExisting: boolean;
      activity: Activity;
    }
  | {
      ok: false;
      httpStatus: number;
      code:
        | "m365_not_connected"
        | "reconsent_required"
        | "event_not_found"
        | "private_event_blocked"
        | "confidential_confirmation_required"
        | "series_master_not_supported"
        | "draft_event_not_supported"
        | "invalid_event"
        | "graph_error";
      message: string;
      reconsentUrl?: string;
    };

export type RefreshLinkedActivityResult = {
  refreshed: boolean;
  unchanged?: boolean;
  skippedReason?: "not_linked" | "viewer_not_bound" | "ttl_fresh";
  changedFields?: string[];
  errorCode?: "m365_not_connected" | "reconsent_required" | "graph_error";
  errorMessage?: string;
  reconsentUrl?: string;
  activity: Activity;
};

export type UnlinkActivityCalendarResult = {
  ok: true;
  activity: Activity;
};

export type ScheduleActivityInOutlookResult =
  | {
      ok: true;
      alreadyLinked: boolean;
      activity: Activity;
      eventId: string;
      joinUrl: string | null;
      webLink: string | null;
      warning?: string;
    }
  | {
      ok: false;
      httpStatus: number;
      code: CreateTeamsCalendarEventErrorCode | "not_found";
      message: string;
      reconsentUrl?: string;
      activity?: Activity;
    };

function emailDomain(email: string): string {
  const parts = email.trim().toLowerCase().split("@");
  return parts.length === 2 ? parts[1]! : "";
}

function buildAttendeeSnapshot(
  event: GraphCalendarEvent,
  matchedByEmail: Map<string, IndexedContactLookupRow>,
): OutlookAttendeeSnapshotItem[] {
  return graphEventAttendees(event).map((att) => {
    const email = att.email.trim().toLowerCase();
    const internal = isInternalEmail(email);
    const matched = internal ? undefined : matchedByEmail.get(email);
    return {
      email,
      name: att.name,
      type: att.type,
      isInternal: internal,
      responseStatus: att.responseStatus ?? null,
      matchedContactId: matched ? toContactTrackingId(matched.id) : null,
    };
  });
}

function computeDurationMinutes(event: GraphCalendarEvent, fallback = 60): number {
  const startMs = graphEventStartMs(event);
  const endMs = graphEventEndMs(event);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
    return Math.max(15, Math.round((endMs - startMs) / 60_000));
  }
  return fallback;
}

function companyCode(company: { id: string; code: string | null }): string {
  return company.code?.trim() || toCompanyTrackingId(company.id);
}

function mapFetchFailure(
  failure: Extract<FetchMailboxEventResult, { ok: false }>,
): {
  httpStatus: number;
  code: "m365_not_connected" | "reconsent_required" | "event_not_found" | "graph_error";
  message: string;
  reconsentUrl?: string;
} {
  if (failure.code === "NOT_CONNECTED") {
    return {
      httpStatus: 403,
      code: "m365_not_connected",
      message: failure.message,
      reconsentUrl: "/api/auth/m365/login?prompt=consent",
    };
  }
  if (failure.code === "RECONSENT_REQUIRED") {
    return {
      httpStatus: 403,
      code: "reconsent_required",
      message: "Microsoft 365 calendar permissions need to be reconnected.",
      reconsentUrl: "/api/auth/m365/login?prompt=consent",
    };
  }
  if (failure.code === "NOT_FOUND") {
    return {
      httpStatus: 404,
      code: "event_not_found",
      message: "This Outlook meeting could not be found in your calendar.",
    };
  }
  return {
    httpStatus: failure.code === "THROTTLED" ? 429 : 502,
    code: "graph_error",
    message: failure.message,
  };
}

/**
 * Resolve a Graph event by mailbox eventId or iCalUId strictly for `userAzureOid`.
 */
async function fetchEventForUser(input: {
  userAzureOid: string;
  eventId?: string | null;
  iCalUId?: string | null;
}): Promise<FetchMailboxEventResult> {
  const trimmedEventId = input.eventId?.trim();
  if (trimmedEventId) {
    return getMailboxEventByIdWithEtag({
      userAzureOid: input.userAzureOid,
      eventId: trimmedEventId,
    });
  }
  const trimmedICal = input.iCalUId?.trim();
  if (trimmedICal) {
    return findMailboxEventByICalUId({
      userAzureOid: input.userAzureOid,
      iCalUId: trimmedICal,
    });
  }
  return { ok: false, code: "NOT_FOUND", message: "Event identifier is required." };
}

/**
 * Inspect a saved Outlook meeting for the Outlook add-in or SmartCRM calendar UI.
 * Never mutates CRM data and never invents contacts/companies.
 */
export async function inspectOutlookEvent(input: {
  userAzureOid: string;
  eventId?: string | null;
  iCalUId?: string | null;
  outlookHost?: string | null;
}): Promise<InspectOutlookEventResult> {
  const prisma = getPrisma();

  const fetched = await fetchEventForUser({
    userAzureOid: input.userAzureOid,
    eventId: input.eventId,
    iCalUId: input.iCalUId,
  });
  if (!fetched.ok) {
    return { status: "error", ...mapFetchFailure(fetched) };
  }
  if (fetched.notModified) {
    return {
      status: "error",
      httpStatus: 404,
      code: "event_not_found",
      message: "Meeting not found in your Outlook calendar.",
    };
  }
  const event = fetched.event;

  const sensitivityPolicy = classifyEventSensitivity(event.sensitivity);
  if (sensitivityPolicy === "excluded") {
    return {
      status: "blocked_private",
      sensitivity: event.sensitivity ?? "private",
      reason: "Private or personal Outlook meetings cannot be linked into SmartCRM.",
    };
  }

  const recurrenceInstanceKey = computeRecurrenceInstanceKey(event);
  if (recurrenceInstanceKey === null) {
    return {
      status: "blocked_series_master",
      reason:
        "Recurring series masters cannot be linked directly. Open a specific date occurrence in Outlook to link it.",
    };
  }

  const iCalUId = event.iCalUId?.trim() || event.id;
  const startMs = graphEventStartMs(event);
  const endMs = graphEventEndMs(event);

  // Check if already linked (by binding first, then canonical iCalUId + occurrence key)
  let linkedRow = null;
  const existingBinding = await prisma.activityCalendarBinding.findUnique({
    where: {
      userAzureOid_mailboxEventId: {
        userAzureOid: input.userAzureOid,
        mailboxEventId: event.id,
      },
    },
    select: { activityId: true },
  });
  if (existingBinding) {
    linkedRow = await prisma.activity.findUnique({
      where: { id: existingBinding.activityId },
      select: activityRowSelect,
    });
  }
  if (!linkedRow && iCalUId) {
    linkedRow = await prisma.activity.findUnique({
      where: {
        outlookICalUid_outlookRecurrenceInstanceKey: {
          outlookICalUid: iCalUId,
          outlookRecurrenceInstanceKey: recurrenceInstanceKey,
        },
      },
      select: activityRowSelect,
    });
  }

  const attendees = graphEventAttendees(event);
  const internalAttendees: Array<{ email: string; name: string; responseStatus: string | null }> = [];
  const externalAttendees: typeof attendees = [];
  for (const att of attendees) {
    if (isInternalEmail(att.email)) {
      internalAttendees.push({
        email: att.email,
        name: att.name,
        responseStatus: att.responseStatus ?? null,
      });
    } else {
      externalAttendees.push(att);
    }
  }

  const matchedMap = await findContactsByEmails(externalAttendees.map((a) => a.email));
  const matchedContacts: InspectMatchedContact[] = [];
  const unmatchedAttendees: InspectUnmatchedAttendee[] = [];
  const derivedCompanyMap = new Map<string, InspectCompanyOption>();

  for (const att of externalAttendees) {
    const email = att.email.trim().toLowerCase();
    const match = matchedMap.get(email);
    if (match) {
      matchedContacts.push({
        contactUuid: match.id,
        contactId: toContactTrackingId(match.id),
        fullName: match.fullName,
        email,
        jobTitle: match.jobTitle,
        companyUuid: match.companyId,
        companyId: match.companyId
          ? match.companyCode?.trim() || toCompanyTrackingId(match.companyId)
          : null,
        companyName: match.companyName,
        responseStatus: att.responseStatus ?? null,
      });
      if (match.companyId && match.companyName) {
        derivedCompanyMap.set(match.companyId, {
          uuid: match.companyId,
          companyId: match.companyCode?.trim() || toCompanyTrackingId(match.companyId),
          name: match.companyName,
          source: "derived",
        });
      }
    } else {
      const domain = emailDomain(email);
      unmatchedAttendees.push({
        email,
        name: att.name,
        domain,
        isFreeMail: isFreeMailDomain(domain),
        responseStatus: att.responseStatus ?? null,
      });
    }
  }

  const explicitCompanyMap = new Map<string, InspectCompanyOption>();
  if (linkedRow?.company) {
    explicitCompanyMap.set(linkedRow.company.id, {
      uuid: linkedRow.company.id,
      companyId: companyCode(linkedRow.company),
      name: linkedRow.company.name,
      source: "explicit",
    });
  }
  for (const link of linkedRow?.companyLinks ?? []) {
    explicitCompanyMap.set(link.company.id, {
      uuid: link.company.id,
      companyId: companyCode(link.company),
      name: link.company.name,
      source: "explicit",
    });
  }

  const allRelevantCompanyUuids = [
    ...new Set([...derivedCompanyMap.keys(), ...explicitCompanyMap.keys()]),
  ];

  // Scope available opportunities to the companies relevant to this meeting
  const [opportunities, projects, hasCalendarsReadWrite] = await Promise.all([
    allRelevantCompanyUuids.length > 0
      ? prisma.opportunity.findMany({
          where: {
            companyId: { in: allRelevantCompanyUuids },
            stage: { notIn: ["closed_lost"] },
          },
          select: {
            id: true,
            code: true,
            name: true,
            stage: true,
            company: { select: { id: true, code: true, name: true } },
          },
          orderBy: { updatedAt: "desc" },
          take: 25,
        })
      : Promise.resolve([]),
    prisma.projectWorkspace.findMany({
      select: { id: true, name: true, kind: true },
      orderBy: { updatedAt: "desc" },
      take: 25,
    }),
    hasM365Scope(input.userAzureOid, "Calendars.ReadWrite"),
  ]);

  return {
    status: "ok",
    event: {
      eventId: event.id,
      iCalUId,
      recurrenceInstanceKey,
      subject: event.subject?.trim() || "Untitled Meeting",
      startIso: Number.isFinite(startMs) ? new Date(startMs).toISOString() : new Date().toISOString(),
      endIso: Number.isFinite(endMs) ? new Date(endMs).toISOString() : null,
      durationMinutes: computeDurationMinutes(event),
      isOnlineMeeting: Boolean(event.isOnlineMeeting || extractTeamsJoinUrl(event)),
      isOrganizer: Boolean(event.isOrganizer),
      isCancelled: Boolean(event.isCancelled),
      isDraft: Boolean(event.isDraft),
      sensitivity: event.sensitivity ?? "normal",
      requiresConfidentialConfirm: sensitivityPolicy === "warn_confirm",
      webLink: event.webLink?.trim() || null,
      joinUrl: extractTeamsJoinUrl(event) || null,
      location: event.location?.displayName?.trim() || null,
      organizerEmail: event.organizer?.emailAddress?.address?.trim().toLowerCase() || null,
      organizerName: event.organizer?.emailAddress?.name?.trim() || null,
    },
    alreadyLinked: Boolean(linkedRow),
    linkedActivity: linkedRow ? rowToActivity(linkedRow) : null,
    matchedContacts,
    unmatchedAttendees,
    internalAttendees,
    derivedCompanies: [...derivedCompanyMap.values()],
    explicitCompanies: [...explicitCompanyMap.values()],
    availableOpportunities: opportunities.map((o) => ({
      id: o.id,
      code: o.code,
      title: o.name,
      companyId: companyCode(o.company),
      companyName: o.company.name,
      stage: o.stage,
    })),
    availableProjects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      stage: p.kind,
    })),
    hasCalendarsReadWrite,
  };
}

/**
 * Explicitly opt-in link a saved Outlook meeting to SmartCRM.
 * Idempotent across users via (outlookICalUid, outlookRecurrenceInstanceKey).
 * Never auto-creates Contacts or Companies.
 */
export async function linkOutlookEvent(
  input: LinkOutlookEventInput,
): Promise<LinkOutlookEventResult> {
  const prisma = getPrisma();

  let event: GraphCalendarEvent | null = input.preFetchedEvent ?? null;
  let etag: string | null = event?.["@odata.etag"] ?? null;
  if (!event) {
    const fetched = await fetchEventForUser({
      userAzureOid: input.userAzureOid,
      eventId: input.eventId,
      iCalUId: input.iCalUId,
    });
    if (!fetched.ok) {
      return { ok: false, ...mapFetchFailure(fetched) };
    }
    if (!fetched.notModified) {
      event = fetched.event;
      etag = fetched.etag;
    }
  }

  if (!event) {
    return {
      ok: false,
      httpStatus: 404,
      code: "event_not_found",
      message: "Meeting not found in your Outlook calendar.",
    };
  }

  const sensitivityPolicy = classifyEventSensitivity(event.sensitivity);
  if (sensitivityPolicy === "excluded") {
    return {
      ok: false,
      httpStatus: 403,
      code: "private_event_blocked",
      message: "Private or personal Outlook meetings cannot be linked to SmartCRM.",
    };
  }
  if (sensitivityPolicy === "warn_confirm" && !input.confirmConfidential) {
    return {
      ok: false,
      httpStatus: 409,
      code: "confidential_confirmation_required",
      message: "This Outlook meeting is marked Confidential. Confirm before linking to SmartCRM.",
    };
  }

  if (event.isDraft) {
    return {
      ok: false,
      httpStatus: 400,
      code: "draft_event_not_supported",
      message: "Save or send the meeting in Outlook before linking it to SmartCRM.",
    };
  }

  const recurrenceInstanceKey = computeRecurrenceInstanceKey(event);
  if (recurrenceInstanceKey === null) {
    return {
      ok: false,
      httpStatus: 400,
      code: "series_master_not_supported",
      message:
        "Recurring series masters cannot be linked directly. Open a specific date occurrence in Outlook.",
    };
  }

  const startMs = graphEventStartMs(event);
  if (!Number.isFinite(startMs)) {
    return {
      ok: false,
      httpStatus: 400,
      code: "invalid_event",
      message: "The Outlook meeting has no valid start time.",
    };
  }
  const endMs = graphEventEndMs(event);
  const startDate = new Date(startMs);
  const endDate =
    Number.isFinite(endMs) && endMs > startMs
      ? new Date(endMs)
      : new Date(startMs + 60 * 60_000);
  const durationMinutes = computeDurationMinutes(event);
  const iCalUId = event.iCalUId?.trim() || event.id;
  const joinUrl = extractTeamsJoinUrl(event) || null;
  const webLink = event.webLink?.trim() || null;
  const isTeams = Boolean(joinUrl || event.isOnlineMeeting);
  const displayType = isTeams ? "Teams Meeting" : "Meeting";
  const subject = event.subject?.trim() || "Meeting";

  // Match external attendees against Contact Registry (indexed)
  const attendees = graphEventAttendees(event);
  const externalEmails = attendees
    .filter((a) => !isInternalEmail(a.email))
    .map((a) => a.email);
  const matchedMap = await findContactsByEmails(externalEmails);
  const outlookMatchedContactUuids = [...new Set([...matchedMap.values()].map((c) => c.id))];
  const attendeeSnapshot = buildAttendeeSnapshot(event, matchedMap);

  // Resolve explicit user selections
  const manualContactUuids: string[] = [];
  for (const cid of input.contactIds ?? []) {
    const resolved = await resolveContactUuid(cid);
    if (resolved) manualContactUuids.push(resolved.id);
  }
  const explicitCompanyUuids: string[] = [];
  for (const compId of input.companyIds ?? []) {
    const resolved = await resolveCompanyUuid(compId);
    if (resolved) explicitCompanyUuids.push(resolved.id);
  }

  let resolvedOpportunityId: string | null = null;
  let opportunityCompanyId: string | null = null;
  if (input.opportunityId?.trim()) {
    const opp = await prisma.opportunity.findFirst({
      where: {
        OR: [{ id: input.opportunityId.trim() }, { code: input.opportunityId.trim() }],
      },
      select: { id: true, companyId: true },
    });
    if (opp) {
      resolvedOpportunityId = opp.id;
      opportunityCompanyId = opp.companyId;
    }
  }

  let resolvedProjectId: string | null = null;
  if (input.projectId?.trim()) {
    const proj = await prisma.projectWorkspace.findUnique({
      where: { id: input.projectId.trim() },
      select: { id: true },
    });
    if (proj) resolvedProjectId = proj.id;
  }

  // Primary company column (legacy single-company field): first explicit company, else first derived company, else opp company
  const firstDerivedCompanyUuid =
    [...matchedMap.values()].find((c) => c.companyId)?.companyId ?? null;
  const primaryCompanyUuid =
    explicitCompanyUuids[0] ?? firstDerivedCompanyUuid ?? opportunityCompanyId ?? null;

  const now = new Date();
  const syncState = event.isCancelled ? "cancelled_in_outlook" : "linked";

  const executeMergeOrCreate = async (): Promise<{
    created: boolean;
    mergedIntoExisting: boolean;
    activity: Activity;
  }> => {
    return prisma.$transaction(async (tx) => {
      // 1. Check for existing binding or canonical Activity
      const existingBinding = await tx.activityCalendarBinding.findUnique({
        where: {
          userAzureOid_mailboxEventId: {
            userAzureOid: input.userAzureOid,
            mailboxEventId: event.id,
          },
        },
        select: { activityId: true },
      });
      const existingActivity = existingBinding
        ? await tx.activity.findUnique({
            where: { id: existingBinding.activityId },
            select: activityRowSelect,
          })
        : await tx.activity.findUnique({
            where: {
              outlookICalUid_outlookRecurrenceInstanceKey: {
                outlookICalUid: iCalUId,
                outlookRecurrenceInstanceKey: recurrenceInstanceKey,
              },
            },
            select: activityRowSelect,
          });

      if (existingActivity) {
        // Upsert current user's calendar binding
        await tx.activityCalendarBinding.upsert({
          where: {
            userAzureOid_mailboxEventId: {
              userAzureOid: input.userAzureOid,
              mailboxEventId: event.id,
            },
          },
          create: {
            activityId: existingActivity.id,
            userAzureOid: input.userAzureOid,
            mailboxEventId: event.id,
            isOrganizer: Boolean(event.isOrganizer),
            etag,
            webLink,
            joinUrl,
            lastSyncedAt: now,
            lastSyncStatus: event.isCancelled ? "cancelled_in_outlook" : "ok",
          },
          update: {
            activityId: existingActivity.id,
            isOrganizer: Boolean(event.isOrganizer),
            etag,
            webLink,
            joinUrl,
            lastSyncedAt: now,
            lastSyncStatus: event.isCancelled ? "cancelled_in_outlook" : "ok",
            lastSyncErrorCode: null,
          },
        });

        // Merge matched contacts (respecting manual_excluded!)
        const existingContactMap = new Map(
          (existingActivity.contactLinks ?? []).map((l) => [l.contactId, l.source]),
        );
        for (const cid of outlookMatchedContactUuids) {
          if (!existingContactMap.has(cid)) {
            await tx.activityContact.create({
              data: { activityId: existingActivity.id, contactId: cid, source: "outlook_matched" },
            });
            existingContactMap.set(cid, "outlook_matched");
          }
        }
        for (const cid of manualContactUuids) {
          const prev = existingContactMap.get(cid);
          if (!prev) {
            await tx.activityContact.create({
              data: { activityId: existingActivity.id, contactId: cid, source: "manual_added" },
            });
          } else if (prev === "manual_excluded") {
            await tx.activityContact.update({
              where: {
                activityId_contactId: { activityId: existingActivity.id, contactId: cid },
              },
              data: { source: "manual_added" },
            });
          }
        }

        // Merge explicit companies
        for (const compId of explicitCompanyUuids) {
          await tx.activityCompany.upsert({
            where: {
              activityId_companyId: { activityId: existingActivity.id, companyId: compId },
            },
            create: { activityId: existingActivity.id, companyId: compId },
            update: {},
          });
        }

        const existingDetails =
          existingActivity.details && typeof existingActivity.details === "object"
            ? { ...(existingActivity.details as Record<string, unknown>) }
            : {};
        const updatedDetails = {
          ...existingDetails,
          ActivityType: displayType,
          DurationMinutes: durationMinutes,
          TeamsScheduled: true,
          TeamsEventId: event.id,
          TeamsJoinUrl: joinUrl ?? (existingDetails.TeamsJoinUrl as string | undefined),
          TeamsWebLink: webLink ?? (existingDetails.TeamsWebLink as string | undefined),
          OutlookAttendeesSnapshot: attendeeSnapshot,
          M365Targets: {
            ...inferM365Targets(displayType),
            ...((existingDetails.M365Targets as Record<string, boolean> | undefined) ?? {}),
            outlook: true,
            ...(isTeams ? { teams: true } : {}),
          },
        };

        const updatedRow = await tx.activity.update({
          where: { id: existingActivity.id },
          data: {
            title: subject,
            startDate,
            endDate,
            calendarSyncState: syncState,
            ...(resolvedOpportunityId !== null ? { opportunityId: resolvedOpportunityId } : {}),
            ...(resolvedProjectId !== null ? { projectId: resolvedProjectId } : {}),
            ...(!existingActivity.companyId && primaryCompanyUuid
              ? { companyId: primaryCompanyUuid }
              : {}),
            details: JSON.parse(JSON.stringify(updatedDetails)) as Prisma.InputJsonObject,
          },
          select: activityRowSelect,
        });

        return {
          created: false,
          mergedIntoExisting: true,
          activity: rowToActivity(updatedRow),
        };
      }

      // 2. Create fresh Activity + CalendarBinding + ActivityContact + ActivityCompany
      const contactRowsMap = new Map<string, "outlook_matched" | "manual_added">();
      for (const cid of outlookMatchedContactUuids) contactRowsMap.set(cid, "outlook_matched");
      for (const cid of manualContactUuids) {
        if (!contactRowsMap.has(cid)) contactRowsMap.set(cid, "manual_added");
      }

      const detailsPayload: Record<string, unknown> = {
        ActivityType: displayType,
        ActivityDate: startDate.toISOString(),
        ActivityEndDate: endDate.toISOString(),
        Subject: subject,
        ActivityDescription: event.bodyPreview?.trim() || "",
        Summary: subject,
        KeyDecisions: [],
        AgreedActions: [],
        Risks: [],
        LinkedDocuments: [],
        LinkedDeals: [],
        ActionRequired: false,
        NextAction: "",
        NextActionDate: "",
        ActionStatus: startMs > Date.now() ? "Planned" : "Completed",
        ActionOutcome: "",
        DurationMinutes: durationMinutes,
        M365Targets: {
          ...inferM365Targets(displayType),
          outlook: true,
          ...(isTeams ? { teams: true } : {}),
        },
        TeamsScheduled: true,
        TeamsEventId: event.id,
        TeamsJoinUrl: joinUrl ?? undefined,
        TeamsWebLink: webLink ?? undefined,
        OutlookMessageId: input.externalMessageId?.trim() || undefined,
        OutlookConversationId: input.conversationId?.trim() || undefined,
        OutlookAttendeesSnapshot: attendeeSnapshot,
      };

      const createdRow = await tx.activity.create({
        data: {
          activityType: isTeams ? "TEAMS_MEETING" : "MEETING",
          title: subject,
          startDate,
          endDate,
          completedAt: startMs > Date.now() ? null : startDate,
          isAiProposed: false,
          companyId: primaryCompanyUuid,
          opportunityId: resolvedOpportunityId,
          projectId: resolvedProjectId,
          outlookICalUid: iCalUId,
          outlookRecurrenceInstanceKey: recurrenceInstanceKey,
          calendarSyncState: syncState,
          details: JSON.parse(JSON.stringify(detailsPayload)) as Prisma.InputJsonObject,
          calendarBindings: {
            create: {
              userAzureOid: input.userAzureOid,
              mailboxEventId: event.id,
              isOrganizer: Boolean(event.isOrganizer),
              etag,
              webLink,
              joinUrl,
              lastSyncedAt: now,
              lastSyncStatus: event.isCancelled ? "cancelled_in_outlook" : "ok",
            },
          },
          ...(contactRowsMap.size > 0
            ? {
                contactLinks: {
                  create: [...contactRowsMap.entries()].map(([contactId, source]) => ({
                    contactId,
                    source,
                  })),
                },
              }
            : {}),
          ...(explicitCompanyUuids.length > 0
            ? {
                companyLinks: {
                  create: explicitCompanyUuids.map((companyId) => ({ companyId })),
                },
              }
            : {}),
        },
        select: activityRowSelect,
      });

      return {
        created: true,
        mergedIntoExisting: false,
        activity: rowToActivity(createdRow),
      };
    });
  };

  let outcome: { created: boolean; mergedIntoExisting: boolean; activity: Activity };
  try {
    outcome = await executeMergeOrCreate();
  } catch (error) {
    // Concurrent colleague link on the same (iCalUId, recurrenceInstanceKey): retry into merge path
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      outcome = await executeMergeOrCreate();
    } else {
      throw error;
    }
  }

  if (input.userEmail) {
    await logAuditEvent({
      userId: input.userAzureOid,
      userEmail: input.userEmail,
      userName: input.userName ?? null,
      action: "calendar.link",
      entityType: "Activity",
      entityId: outcome.activity.ActivityID,
      metadata: {
        created: outcome.created,
        mergedIntoExisting: outcome.mergedIntoExisting,
        iCalUId,
        recurrenceInstanceKey,
        outlookHost: input.outlookHost ?? null,
        confidentialConfirmed: Boolean(input.confirmConfidential),
      },
    });
  }

  return { ok: true, ...outcome };
}

/**
 * Throttled ETag-aware Outlook -> CRM refresh for an already-linked Activity.
 * - Updates ONLY the Calendar-Owned Envelope (subject, start, end, duration, joinUrl, webLink, attendee snapshot, status).
 * - Preserves CRM-owned notes, decisions, actions, manual_added contacts, and manual_excluded contacts.
 * - Silently skips when the current viewer has no binding for the event (never breaks colleague views).
 */
export async function refreshLinkedActivity(input: {
  activityId: string;
  userAzureOid: string;
  force?: boolean;
}): Promise<RefreshLinkedActivityResult> {
  const prisma = getPrisma();
  const seqMatch = /^ACT-(\d+)$/i.exec(input.activityId.trim());
  const existing = await prisma.activity.findFirst({
    where: seqMatch
      ? { seq: Number(seqMatch[1]) }
      : /^\d+$/.test(input.activityId.trim())
        ? { seq: Number(input.activityId.trim()) }
        : { id: input.activityId.trim() },
    select: {
      ...activityRowSelect,
      calendarBindings: {
        select: {
          id: true,
          userAzureOid: true,
          mailboxEventId: true,
          isOrganizer: true,
          etag: true,
          webLink: true,
          joinUrl: true,
          lastSyncedAt: true,
          lastSyncStatus: true,
          lastSyncErrorCode: true,
        },
        orderBy: { updatedAt: "desc" as const },
      },
    },
  });

  if (!existing) {
    throw new Error(`Activity not found: ${input.activityId}`);
  }

  const currentActivity = rowToActivity(existing);
  const bindings = existing.calendarBindings ?? [];
  if (!existing.outlookICalUid && bindings.length === 0) {
    return {
      refreshed: false,
      skippedReason: "not_linked",
      activity: currentActivity,
    };
  }

  const viewerBinding =
    bindings.find((b) => b.userAzureOid === input.userAzureOid) ?? null;

  if (!viewerBinding) {
    // Only attempt cross-colleague binding discovery on explicit manual refresh
    if (!input.force || !existing.outlookICalUid) {
      return {
        refreshed: false,
        skippedReason: "viewer_not_bound",
        activity: currentActivity,
      };
    }
    try {
      const colleagueRes = await findMailboxEventByICalUId({
        userAzureOid: input.userAzureOid,
        iCalUId: existing.outlookICalUid,
        occurrenceKey: existing.outlookRecurrenceInstanceKey,
      });
      if (!colleagueRes.ok || colleagueRes.notModified) {
        return {
          refreshed: false,
          skippedReason: "viewer_not_bound",
          activity: currentActivity,
        };
      }
      const colleagueEvent = colleagueRes.event;
      // Bind this viewer to the same Activity and refresh
      const createdBinding = await prisma.activityCalendarBinding.create({
        data: {
          activityId: existing.id,
          userAzureOid: input.userAzureOid,
          mailboxEventId: colleagueEvent.id,
          isOrganizer: Boolean(colleagueEvent.isOrganizer),
          etag: colleagueRes.etag ?? colleagueEvent["@odata.etag"] ?? null,
          webLink: colleagueEvent.webLink?.trim() || null,
          joinUrl: extractTeamsJoinUrl(colleagueEvent) || null,
          lastSyncedAt: null,
          lastSyncStatus: "ok",
        },
      });
      return refreshLinkedActivity({
        activityId: existing.id,
        userAzureOid: createdBinding.userAzureOid,
        force: true,
      });
    } catch {
      return {
        refreshed: false,
        skippedReason: "viewer_not_bound",
        activity: currentActivity,
      };
    }
  }

  // 90s TTL check unless explicitly forced
  if (
    !input.force &&
    viewerBinding.lastSyncedAt &&
    Date.now() - viewerBinding.lastSyncedAt.getTime() < REFRESH_TTL_MS
  ) {
    return {
      refreshed: false,
      skippedReason: "ttl_fresh",
      activity: currentActivity,
    };
  }

  const now = new Date();
  const fetched = await getMailboxEventByIdWithEtag({
    userAzureOid: input.userAzureOid,
    eventId: viewerBinding.mailboxEventId,
    etag: input.force ? null : viewerBinding.etag,
  });

  if (!fetched.ok) {
    if (fetched.code === "NOT_FOUND") {
      const updatedRow = await prisma.$transaction(async (tx) => {
        await tx.activityCalendarBinding.update({
          where: { id: viewerBinding.id },
          data: {
            lastSyncedAt: now,
            lastSyncStatus: "removed_in_outlook",
            lastSyncErrorCode: "ErrorItemNotFound",
          },
        });
        return tx.activity.update({
          where: { id: existing.id },
          data: { calendarSyncState: "removed_from_outlook" },
          select: activityRowSelect,
        });
      });
      return {
        refreshed: true,
        changedFields: ["status"],
        activity: rowToActivity(updatedRow),
      };
    }
    const mapped = mapFetchFailure(fetched);
    await prisma.activityCalendarBinding.update({
      where: { id: viewerBinding.id },
      data: {
        lastSyncedAt: now,
        lastSyncStatus: mapped.code === "reconsent_required" ? "consent_required" : "error",
        lastSyncErrorCode: fetched.code,
      },
    });
    return {
      refreshed: false,
      errorCode: mapped.code === "event_not_found" ? "graph_error" : mapped.code,
      errorMessage: mapped.message,
      reconsentUrl: mapped.reconsentUrl,
      activity: currentActivity,
    };
  }

  if (fetched.notModified) {
    await prisma.activityCalendarBinding.update({
      where: { id: viewerBinding.id },
      data: { lastSyncedAt: now, lastSyncStatus: "ok", lastSyncErrorCode: null },
    });
    return {
      refreshed: false,
      unchanged: true,
      activity: currentActivity,
    };
  }

  const event = fetched.event;

  // If organizer switched the meeting to private/personal, stop syncing its content
  if (classifyEventSensitivity(event.sensitivity) === "excluded") {
    const updatedRow = await prisma.$transaction(async (tx) => {
      await tx.activityCalendarBinding.update({
        where: { id: viewerBinding.id },
        data: {
          lastSyncedAt: now,
          lastSyncStatus: "private_hidden",
          lastSyncErrorCode: "sensitivity_private",
        },
      });
      return tx.activity.update({
        where: { id: existing.id },
        data: { calendarSyncState: "removed_from_outlook" },
        select: activityRowSelect,
      });
    });
    return {
      refreshed: true,
      changedFields: ["status"],
      activity: rowToActivity(updatedRow),
    };
  }

  const changedFields: string[] = [];
  const nextSubject = event.subject?.trim() || existing.title;
  if (nextSubject !== existing.title) changedFields.push("subject");

  const startMs = graphEventStartMs(event);
  const endMs = graphEventEndMs(event);
  const nextStart = Number.isFinite(startMs) ? new Date(startMs) : existing.startDate;
  const nextEnd =
    Number.isFinite(endMs) && Number.isFinite(startMs) && endMs > startMs
      ? new Date(endMs)
      : existing.endDate;
  if (nextStart?.getTime() !== existing.startDate?.getTime()) changedFields.push("startDate");
  if (nextEnd?.getTime() !== existing.endDate?.getTime()) changedFields.push("endDate");

  const nextSyncState = event.isCancelled ? "cancelled_in_outlook" : "linked";
  if (nextSyncState !== existing.calendarSyncState) changedFields.push("status");

  const joinUrl = extractTeamsJoinUrl(event) || viewerBinding.joinUrl;
  const webLink = event.webLink?.trim() || viewerBinding.webLink;
  const durationMinutes = computeDurationMinutes(event, currentActivity.DurationMinutes ?? 60);

  // Match newly added external attendees (respecting manual_excluded and never dropping manual_added)
  const attendees = graphEventAttendees(event);
  const externalEmails = attendees
    .filter((a) => !isInternalEmail(a.email))
    .map((a) => a.email);
  const matchedMap = await findContactsByEmails(externalEmails);
  const attendeeSnapshot = buildAttendeeSnapshot(event, matchedMap);

  const updatedRow = await prisma.$transaction(async (tx) => {
    await tx.activityCalendarBinding.update({
      where: { id: viewerBinding.id },
      data: {
        isOrganizer: Boolean(event.isOrganizer),
        etag: fetched.etag ?? viewerBinding.etag,
        webLink,
        joinUrl,
        lastSyncedAt: now,
        lastSyncStatus: event.isCancelled ? "cancelled_in_outlook" : "ok",
        lastSyncErrorCode: null,
      },
    });

    const existingContactMap = new Map(
      (existing.contactLinks ?? []).map((l) => [l.contactId, l.source]),
    );
    for (const match of matchedMap.values()) {
      if (!existingContactMap.has(match.id)) {
        await tx.activityContact.create({
          data: { activityId: existing.id, contactId: match.id, source: "outlook_matched" },
        });
        changedFields.push("attendees");
      }
    }

    const existingDetails =
      existing.details && typeof existing.details === "object"
        ? { ...(existing.details as Record<string, unknown>) }
        : {};
    const mergedDetails = {
      ...existingDetails,
      Subject: nextSubject,
      ActivityDate: nextStart?.toISOString() ?? existingDetails.ActivityDate,
      ActivityEndDate: nextEnd?.toISOString() ?? existingDetails.ActivityEndDate,
      DurationMinutes: durationMinutes,
      TeamsJoinUrl: joinUrl ?? undefined,
      TeamsWebLink: webLink ?? undefined,
      OutlookAttendeesSnapshot: attendeeSnapshot,
    };

    return tx.activity.update({
      where: { id: existing.id },
      data: {
        title: nextSubject,
        startDate: nextStart,
        endDate: nextEnd,
        calendarSyncState: nextSyncState,
        details: JSON.parse(JSON.stringify(mergedDetails)) as Prisma.InputJsonObject,
      },
      select: activityRowSelect,
    });
  });

  return {
    refreshed: true,
    unchanged: changedFields.length === 0,
    changedFields: [...new Set(changedFields)],
    activity: rowToActivity(updatedRow),
  };
}

/**
 * Unlink a SmartCRM Activity from Outlook.
 * Keeps the Outlook calendar meeting intact (never deletes from Graph) and keeps all CRM notes/contacts/companies.
 */
export async function unlinkActivityCalendar(input: {
  activityId: string;
  userAzureOid: string;
  userEmail?: string | null;
  userName?: string | null;
}): Promise<UnlinkActivityCalendarResult> {
  const prisma = getPrisma();
  const seqMatch = /^ACT-(\d+)$/i.exec(input.activityId.trim());
  const existing = await prisma.activity.findFirst({
    where: seqMatch
      ? { seq: Number(seqMatch[1]) }
      : /^\d+$/.test(input.activityId.trim())
        ? { seq: Number(input.activityId.trim()) }
        : { id: input.activityId.trim() },
    select: activityRowSelect,
  });

  if (!existing) {
    throw new Error(`Activity not found: ${input.activityId}`);
  }

  const prevICalUId = existing.outlookICalUid;

  const updatedRow = await prisma.$transaction(async (tx) => {
    await tx.activityCalendarBinding.deleteMany({
      where: { activityId: existing.id },
    });

    const existingDetails =
      existing.details && typeof existing.details === "object"
        ? { ...(existing.details as Record<string, unknown>) }
        : {};
    const cleanedDetails = {
      ...existingDetails,
      TeamsScheduled: false,
      TeamsEventId: undefined,
    };

    return tx.activity.update({
      where: { id: existing.id },
      data: {
        outlookICalUid: null,
        outlookRecurrenceInstanceKey: null,
        calendarSyncState: "unlinked",
        details: JSON.parse(JSON.stringify(cleanedDetails)) as Prisma.InputJsonObject,
      },
      select: activityRowSelect,
    });
  });

  const activity = rowToActivity(updatedRow);
  if (input.userEmail) {
    await logAuditEvent({
      userId: input.userAzureOid,
      userEmail: input.userEmail,
      userName: input.userName ?? null,
      action: "calendar.unlink",
      entityType: "Activity",
      entityId: activity.ActivityID,
      metadata: { previousICalUId: prevICalUId },
    });
  }

  return { ok: true, activity };
}

/**
 * Two-phase SmartCRM -> Outlook meeting creation with transactionId idempotency.
 * Never fakes TeamsScheduled = true on failure; never falls back to another user's M365 token.
 */
export async function scheduleActivityInOutlook(input: {
  activityId: string;
  userAzureOid: string;
  userEmail?: string | null;
  userName?: string | null;
  title?: string;
  body?: string;
  isOnlineMeeting?: boolean;
}): Promise<ScheduleActivityInOutlookResult> {
  const prisma = getPrisma();
  const seqMatch = /^ACT-(\d+)$/i.exec(input.activityId.trim());
  const existing = await prisma.activity.findFirst({
    where: seqMatch
      ? { seq: Number(seqMatch[1]) }
      : /^\d+$/.test(input.activityId.trim())
        ? { seq: Number(input.activityId.trim()) }
        : { id: input.activityId.trim() },
    select: activityRowSelect,
  });

  if (!existing) {
    return {
      ok: false,
      httpStatus: 404,
      code: "not_found",
      message: `Activity not found: ${input.activityId}`,
    };
  }

  const activity = rowToActivity(existing);

  // Already linked with a calendar binding -> idempotent return
  const existingBinding = (existing.calendarBindings ?? [])[0];
  if (existing.calendarSyncState === "linked" && existingBinding) {
    return {
      ok: true,
      alreadyLinked: true,
      activity,
      eventId: existingBinding.mailboxEventId,
      joinUrl: existingBinding.joinUrl,
      webLink: existingBinding.webLink,
    };
  }

  // Phase 1: persist stable transactionId & pending state before calling Graph
  const isRetry = Boolean(existing.calendarTransactionId?.trim());
  const transactionId = existing.calendarTransactionId?.trim() || crypto.randomUUID();
  await prisma.activity.update({
    where: { id: existing.id },
    data: {
      calendarTransactionId: transactionId,
      calendarSyncState: "pending_outlook_create",
    },
  });

  // Resolve attendee emails across ALL companies + LinkedContactIds
  const companies = await readLiveCompanies();
  const attendeeEmails = resolveActivityAttendeeEmails(activity, companies);

  const isTeams =
    input.isOnlineMeeting ??
    (activity.ActivityType === "Teams Meeting" || Boolean(activity.M365Targets?.teams));

  const startMs = Date.parse(activity.ActivityDate);
  const durationMinutes = Math.max(15, activity.DurationMinutes ?? 60);
  const startIso = Number.isFinite(startMs)
    ? new Date(startMs).toISOString()
    : new Date().toISOString();
  const endIso = new Date(Date.parse(startIso) + durationMinutes * 60_000).toISOString();

  const graphResult = await createTeamsCalendarEvent({
    userAzureOid: input.userAzureOid,
    smartcrmActivityId: activity.ActivityID,
    transactionId,
    isRetry,
    isOnlineMeeting: isTeams,
    subject: input.title?.trim() || activity.Subject,
    startIso,
    endIso,
    attendeeEmails,
    body: input.body ?? activity.ActivityDescription ?? "",
  });

  if (!graphResult.ok) {
    const failedRow = await prisma.activity.update({
      where: { id: existing.id },
      data: { calendarSyncState: "outlook_create_failed" },
      select: activityRowSelect,
    });
    const httpStatus =
      graphResult.code === "RECONSENT_REQUIRED" || graphResult.code === "NOT_CONNECTED"
        ? 403
        : graphResult.code === "INVALID_RECIPIENT"
          ? 400
          : graphResult.code === "THROTTLED"
            ? 429
            : 502;
    return {
      ok: false,
      httpStatus,
      code: graphResult.code,
      message: graphResult.message,
      reconsentUrl: graphResult.reconsentUrl,
      activity: rowToActivity(failedRow),
    };
  }

  // Phase 2: atomically record calendar binding & mark linked
  const createdEvent = graphResult.event;
  const now = new Date();
  const iCalUId = createdEvent.iCalUId || createdEvent.eventId;
  const recurrenceKey = "single";

  const linkedRow = await prisma.$transaction(async (tx) => {
    await tx.activityCalendarBinding.upsert({
      where: {
        userAzureOid_mailboxEventId: {
          userAzureOid: input.userAzureOid,
          mailboxEventId: createdEvent.eventId,
        },
      },
      create: {
        activityId: existing.id,
        userAzureOid: input.userAzureOid,
        mailboxEventId: createdEvent.eventId,
        isOrganizer: true,
        etag: createdEvent.etag,
        webLink: createdEvent.webLink,
        joinUrl: createdEvent.joinUrl,
        lastSyncedAt: now,
        lastSyncStatus: "ok",
      },
      update: {
        isOrganizer: true,
        etag: createdEvent.etag,
        webLink: createdEvent.webLink,
        joinUrl: createdEvent.joinUrl,
        lastSyncedAt: now,
        lastSyncStatus: "ok",
        lastSyncErrorCode: null,
      },
    });

    const existingDetails =
      existing.details && typeof existing.details === "object"
        ? { ...(existing.details as Record<string, unknown>) }
        : {};
    const updatedDetails = {
      ...existingDetails,
      TeamsScheduled: true,
      TeamsEventId: createdEvent.eventId,
      TeamsJoinUrl: createdEvent.joinUrl ?? undefined,
      TeamsWebLink: createdEvent.webLink ?? undefined,
      M365Targets: {
        ...inferM365Targets(activity.ActivityType),
        ...(activity.M365Targets ?? {}),
        outlook: true,
        ...(isTeams ? { teams: true } : {}),
      },
    };

    return tx.activity.update({
      where: { id: existing.id },
      data: {
        outlookICalUid: iCalUId,
        outlookRecurrenceInstanceKey: recurrenceKey,
        calendarSyncState: "linked",
        details: JSON.parse(JSON.stringify(updatedDetails)) as Prisma.InputJsonObject,
      },
      select: activityRowSelect,
    });
  });

  const updatedActivity = rowToActivity(linkedRow);

  if (input.userEmail) {
    await logAuditEvent({
      userId: input.userAzureOid,
      userEmail: input.userEmail,
      userName: input.userName ?? null,
      action: "calendar.create_in_outlook",
      entityType: "Activity",
      entityId: updatedActivity.ActivityID,
      metadata: {
        eventId: createdEvent.eventId,
        iCalUId,
        attendeeCount: attendeeEmails.length,
        isOnlineMeeting: isTeams,
        reusedExisting: Boolean(graphResult.reusedExisting),
      },
    });
  }

  return {
    ok: true,
    alreadyLinked: false,
    activity: updatedActivity,
    eventId: createdEvent.eventId,
    joinUrl: createdEvent.joinUrl,
    webLink: createdEvent.webLink,
    warning:
      attendeeEmails.length === 0
        ? "Created in your Outlook calendar without external invitees (no valid contact emails on this activity)."
        : undefined,
  };
}

/**
 * Helper to look up an already-linked Activity by Graph eventId or iCalUId using indexed queries.
 */
export async function findLinkedActivityByOutlookIds(input: {
  userAzureOid?: string | null;
  eventId?: string | null;
  iCalUId?: string | null;
  recurrenceInstanceKey?: string | null;
}): Promise<Activity | null> {
  const prisma = getPrisma();
  const eventId = input.eventId?.trim();
  const iCalUId = input.iCalUId?.trim();

  if (eventId && input.userAzureOid) {
    const binding = await prisma.activityCalendarBinding.findUnique({
      where: {
        userAzureOid_mailboxEventId: {
          userAzureOid: input.userAzureOid,
          mailboxEventId: eventId,
        },
      },
      select: { activityId: true },
    });
    if (binding) {
      const row = await prisma.activity.findUnique({
        where: { id: binding.activityId },
        select: activityRowSelect,
      });
      if (row) return rowToActivity(row);
    }
  } else if (eventId) {
    const binding = await prisma.activityCalendarBinding.findFirst({
      where: { mailboxEventId: eventId },
      select: { activityId: true },
    });
    if (binding) {
      const row = await prisma.activity.findUnique({
        where: { id: binding.activityId },
        select: activityRowSelect,
      });
      if (row) return rowToActivity(row);
    }
  }

  if (iCalUId) {
    const row = await prisma.activity.findFirst({
      where: input.recurrenceInstanceKey
        ? {
            outlookICalUid: iCalUId,
            outlookRecurrenceInstanceKey: input.recurrenceInstanceKey,
          }
        : { outlookICalUid: iCalUId },
      select: activityRowSelect,
    });
    if (row) return rowToActivity(row);
  }

  return null;
}

export { getActivity, updateActivityRecord };
