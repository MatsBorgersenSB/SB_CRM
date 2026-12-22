import type { Prisma } from "@/generated/prisma";
import { getPrisma } from "@/lib/prisma";
import { shouldFallbackToJsonPortfolio } from "@/lib/prisma-data-mode";
import { stableNumericId, toCompanyTrackingId, toContactTrackingId } from "@/lib/prisma-mappers";
import {
  createActivity as createJsonActivity,
  deleteActivity as deleteJsonActivity,
  readActivities as readJsonActivities,
  updateActivity as updateJsonActivity,
} from "@/lib/pipeline-db";
import {
  SMART_ACTIVITY_DISPLAY,
  toSmartActivityType,
  type Activity,
  type ActivityEventDetails,
  type CreateActivityInput,
  type SmartActivityType,
  type UpdateActivityInput,
} from "@/types/activity";
import { notifyActivityAssigned } from "@/lib/notifications/living-signals";

/**
 * The one activity store.
 *
 * Prisma `activities` is the durable record: calendar placement and links live
 * in columns, the full business record (owner, next action, decisions,
 * commitments, risks) lives in `details`. The list, the calendar, and every
 * 360 view read from here. The JSON file remains only as the local fallback
 * when no database is configured.
 */

export function isPrismaActivityStore(): boolean {
  const mode = process.env.ACTIVITY_STORE?.trim().toLowerCase();
  if (mode === "json") return false;
  if (mode === "prisma") return true;
  // Local UI with a live registry must read the same store as companies.
  // JSON seed activities belong to seed companies and disappear from Today.
  if (process.env.DATABASE_URL || process.env.DIRECT_URL) return true;
  return !shouldFallbackToJsonPortfolio();
}

export function activityTrackingId(seq: number): string {
  return `ACT-${seq}`;
}

function seqFromId(id: string | number): number | null {
  if (typeof id === "number") return Number.isFinite(id) ? id : null;
  const trimmed = id.trim();
  const match = /^ACT-(\d+)$/i.exec(trimmed);
  if (match) return Number(match[1]);
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

export const activityRowSelect = {
  id: true,
  seq: true,
  activityType: true,
  title: true,
  startDate: true,
  endDate: true,
  isAiProposed: true,
  completedAt: true,
  aiContext: true,
  details: true,
  companyId: true,
  opportunityId: true,
  projectId: true,
  outlookICalUid: true,
  outlookRecurrenceInstanceKey: true,
  calendarSyncState: true,
  calendarTransactionId: true,
  company: { select: { id: true, code: true, name: true } },
  opportunity: {
    select: {
      id: true,
      code: true,
      company: { select: { id: true, code: true, name: true } },
    },
  },
  project: { select: { id: true, name: true } },
  calendarBindings: {
    select: {
      id: true,
      userAzureOid: true,
      mailboxEventId: true,
      isOrganizer: true,
      webLink: true,
      joinUrl: true,
      lastSyncedAt: true,
      lastSyncStatus: true,
      lastSyncErrorCode: true,
    },
    orderBy: { updatedAt: "desc" as const },
  },
  contactLinks: {
    select: {
      contactId: true,
      source: true,
      role: true,
      contact: {
        select: {
          id: true,
          fullName: true,
          firstName: true,
          lastName: true,
          jobTitle: true,
          companyId: true,
          company: { select: { id: true, code: true, name: true } },
        },
      },
    },
  },
  companyLinks: {
    select: {
      companyId: true,
      company: { select: { id: true, code: true, name: true } },
    },
  },
} as const satisfies Prisma.ActivitySelect;

const rowSelect = activityRowSelect;

type Row = {
  id: string;
  seq: number;
  activityType: string;
  title: string;
  startDate: Date | null;
  endDate: Date | null;
  isAiProposed: boolean;
  completedAt: Date | null;
  aiContext: unknown;
  details: unknown;
  companyId: string | null;
  opportunityId: string | null;
  projectId: string | null;
  outlookICalUid: string | null;
  outlookRecurrenceInstanceKey: string | null;
  calendarSyncState: string | null;
  calendarTransactionId: string | null;
  company: { id: string; code: string | null; name: string } | null;
  opportunity: {
    id: string;
    code: string | null;
    company: { id: string; code: string | null; name: string } | null;
  } | null;
  project: { id: string; name: string } | null;
  calendarBindings?: Array<{
    id: string;
    userAzureOid: string;
    mailboxEventId: string;
    isOrganizer: boolean;
    webLink: string | null;
    joinUrl: string | null;
    lastSyncedAt: Date | null;
    lastSyncStatus: string;
    lastSyncErrorCode: string | null;
  }>;
  contactLinks?: Array<{
    contactId: string;
    source: string;
    role: string | null;
    contact: {
      id: string;
      fullName: string | null;
      firstName: string | null;
      lastName: string | null;
      jobTitle: string | null;
      companyId: string | null;
      company: { id: string; code: string | null; name: string } | null;
    };
  }>;
  companyLinks?: Array<{
    companyId: string;
    company: { id: string; code: string | null; name: string };
  }>;
};

function companyCodeOrTracking(company: { id: string; code: string | null }): string {
  return company.code?.trim() || toCompanyTrackingId(company.id);
}

function eventDetailsFromContext(context: unknown): ActivityEventDetails | null {
  if (!context || typeof context !== "object") return null;
  const raw = context as Record<string, unknown>;
  const text = (key: string) =>
    typeof raw[key] === "string" && (raw[key] as string).trim() ? (raw[key] as string).trim() : null;
  const themes = Array.isArray(raw.themes)
    ? raw.themes.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    : [];
  const details: ActivityEventDetails = {
    location: text("location"),
    website: text("website"),
    organizer: text("organizer"),
    objective: text("objective"),
    themes,
  };
  return details.location || details.website || details.organizer || details.objective || themes.length
    ? details
    : null;
}

export function rowToActivity(row: Row): Activity {
  const stored = (row.details && typeof row.details === "object" ? row.details : {}) as Partial<Activity>;
  const smartType = row.activityType as SmartActivityType;
  const displayType = stored.ActivityType ?? SMART_ACTIVITY_DISPLAY[smartType] ?? "Note";
  const activityDate = row.startDate?.toISOString() ?? stored.ActivityDate ?? new Date(0).toISOString();
  const company =
    (row.company ? { Id: stableNumericId(row.company.id), Title: row.company.name } : null) ??
    stored.Company ??
    null;
  const deal =
    (row.opportunity ? { Id: 0, Title: row.opportunity.id } : null) ??
    stored.Deal ??
    null;
  const completed = Boolean(row.completedAt);

  const activeContactLinks = (row.contactLinks ?? []).filter(
    (link) => link.source !== "manual_excluded",
  );
  const linkedContactIds = activeContactLinks.map((link) =>
    toContactTrackingId(link.contactId),
  );

  const explicitCompanyIdSet = new Set<string>();
  if (row.company) explicitCompanyIdSet.add(companyCodeOrTracking(row.company));
  for (const link of row.companyLinks ?? []) {
    explicitCompanyIdSet.add(companyCodeOrTracking(link.company));
  }

  const derivedCompanyIdSet = new Set<string>();
  if (row.opportunity?.company) {
    derivedCompanyIdSet.add(companyCodeOrTracking(row.opportunity.company));
  }
  for (const link of activeContactLinks) {
    if (link.contact.company) {
      derivedCompanyIdSet.add(companyCodeOrTracking(link.contact.company));
    }
  }

  // Merge relational contact links into Stakeholders / LinkedContacts / primary Contact cleanly
  const relationalStakeholders = activeContactLinks.map((link) => {
    const name =
      link.contact.fullName?.trim() ||
      `${link.contact.firstName ?? ""} ${link.contact.lastName ?? ""}`.trim() ||
      "Contact";
    return {
      name,
      role: link.role?.trim() || link.contact.jobTitle?.trim() || "Meeting attendee",
      contactId: toContactTrackingId(link.contactId),
    };
  });
  const relationalLinkedContacts = activeContactLinks.map((link) => ({
    Id: stableNumericId(link.contactId),
    Title:
      link.contact.fullName?.trim() ||
      `${link.contact.firstName ?? ""} ${link.contact.lastName ?? ""}`.trim() ||
      "Contact",
  }));

  const primaryBinding = (row.calendarBindings ?? [])[0] ?? null;
  const isCalendarLinked = Boolean(primaryBinding || row.outlookICalUid);
  const calendarBinding = isCalendarLinked
    ? {
        isLinked: true,
        isOrganizer: Boolean((row.calendarBindings ?? []).some((b) => b.isOrganizer)),
        lastSyncedAt: primaryBinding?.lastSyncedAt?.toISOString() ?? null,
        lastSyncStatus: primaryBinding?.lastSyncStatus ?? "ok",
        lastSyncErrorCode: primaryBinding?.lastSyncErrorCode ?? null,
        webLink: primaryBinding?.webLink ?? stored.TeamsWebLink ?? null,
        joinUrl: primaryBinding?.joinUrl ?? stored.TeamsJoinUrl ?? null,
      }
    : null;

  const primaryContact =
    activeContactLinks.length > 0
      ? {
          Id: stableNumericId(activeContactLinks[0]!.contactId),
          Title: relationalLinkedContacts[0]!.Title,
        }
      : stored.Contact ?? null;

  return {
    ActivityDescription: "",
    ActionRequired: false,
    NextAction: "",
    NextActionDate: "",
    ActionOutcome: "",
    ...stored,
    id: row.seq,
    ActivityID: activityTrackingId(row.seq),
    ActivityType: displayType,
    ActivityDate: activityDate,
    ActivityEndDate: row.endDate?.toISOString() ?? stored.ActivityEndDate,
    Subject: row.title || stored.Subject || "",
    Company: company,
    Contact: primaryContact,
    Deal: deal,
    ProjectId: row.projectId ?? stored.ProjectId ?? null,
    ProjectName: row.project?.name ?? stored.ProjectName ?? null,
    ActionStatus: completed ? "Completed" : stored.ActionStatus ?? "Planned",
    IsAiProposed: row.isAiProposed,
    EventDetails: stored.EventDetails ?? eventDetailsFromContext(row.aiContext),
    LinkedContacts:
      relationalLinkedContacts.length > 0 ? relationalLinkedContacts : stored.LinkedContacts,
    Stakeholders:
      relationalStakeholders.length > 0 ? relationalStakeholders : stored.Stakeholders,
    LinkedContactIds: linkedContactIds.length > 0 ? linkedContactIds : stored.LinkedContactIds,
    ExplicitCompanyIds:
      explicitCompanyIdSet.size > 0 ? [...explicitCompanyIdSet] : stored.ExplicitCompanyIds,
    DerivedCompanyIds:
      derivedCompanyIdSet.size > 0 ? [...derivedCompanyIdSet] : stored.DerivedCompanyIds,
    OutlookICalUid: row.outlookICalUid ?? stored.OutlookICalUid ?? null,
    OutlookRecurrenceInstanceKey:
      row.outlookRecurrenceInstanceKey ?? stored.OutlookRecurrenceInstanceKey ?? null,
    CalendarSyncState:
      (row.calendarSyncState as Activity["CalendarSyncState"]) ??
      stored.CalendarSyncState ??
      null,
    CalendarBinding: calendarBinding,
    TeamsEventId: primaryBinding?.mailboxEventId ?? stored.TeamsEventId,
    TeamsJoinUrl: primaryBinding?.joinUrl ?? stored.TeamsJoinUrl,
    TeamsWebLink: primaryBinding?.webLink ?? stored.TeamsWebLink,
    TeamsScheduled:
      row.calendarSyncState === "outlook_create_failed"
        ? false
        : Boolean(primaryBinding || stored.TeamsScheduled),
    ActivityOwner: stored.ActivityOwner ?? null,
  };
}

function detailsFromActivity(activity: Activity): Prisma.InputJsonObject {
  // Everything except the identity, which is derived from the row.
  const rest: Partial<Activity> = { ...activity };
  delete rest.id;
  delete rest.ActivityID;
  return JSON.parse(JSON.stringify(rest)) as Prisma.InputJsonObject;
}

function columnsFromActivity(activity: Activity) {
  const smartType = toSmartActivityType(activity.ActivityType) || "NOTE";
  const start = activity.ActivityDate ? new Date(activity.ActivityDate) : null;
  const validStart = start && !Number.isNaN(start.getTime()) ? start : null;
  const parsedEnd = activity.ActivityEndDate ? new Date(activity.ActivityEndDate) : null;
  const validExplicitEnd =
    parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : null;
  const end =
    validExplicitEnd ??
    (validStart && activity.DurationMinutes
      ? new Date(validStart.getTime() + activity.DurationMinutes * 60_000)
      : null);
  const event = activity.EventDetails;
  return {
    activityType: smartType,
    title: activity.Subject.trim(),
    startDate: validStart,
    endDate: end,
    completedAt: activity.ActionStatus === "Completed" ? validStart ?? new Date() : null,
    isAiProposed: Boolean(activity.IsAiProposed),
    aiContext: event
      ? {
          location: event.location,
          website: event.website,
          organizer: event.organizer,
          objective: event.objective,
          themes: event.themes,
        }
      : undefined,
    details: detailsFromActivity(activity),
  };
}

export async function resolveCompanyUuid(codeOrId: string): Promise<{ id: string; code: string | null; name: string } | null> {
  const trimmed = codeOrId.trim();
  if (!trimmed) return null;
  const prisma = getPrisma();
  const coMatch = /^CO-([0-9A-F]{8})$/i.exec(trimmed);
  return prisma.company.findFirst({
    where: {
      OR: [
        { id: trimmed },
        { code: trimmed },
        ...(coMatch ? [{ id: { startsWith: coMatch[1].toLowerCase(), mode: "insensitive" as const } }] : []),
      ],
    },
    select: { id: true, code: true, name: true },
  });
}

export async function resolveContactUuid(codeOrId: string): Promise<{
  id: string;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  companyId: string | null;
  company: { id: string; code: string | null; name: string } | null;
} | null> {
  const trimmed = codeOrId.trim();
  if (!trimmed) return null;
  const prisma = getPrisma();
  const ctMatch = /^CT-([0-9A-F]{8})$/i.exec(trimmed);
  return prisma.contact.findFirst({
    where: {
      OR: [
        { id: trimmed },
        ...(ctMatch ? [{ id: { startsWith: ctMatch[1].toLowerCase(), mode: "insensitive" as const } }] : []),
      ],
    },
    select: {
      id: true,
      fullName: true,
      firstName: true,
      lastName: true,
      companyId: true,
      company: { select: { id: true, code: true, name: true } },
    },
  });
}

async function resolveProjectUuid(projectId?: string | null): Promise<string | null> {
  const trimmed = projectId?.trim();
  if (!trimmed) return null;
  const found = await getPrisma().projectWorkspace.findUnique({
    where: { id: trimmed },
    select: { id: true },
  });
  return found?.id ?? null;
}

async function collectContactUuidsFromInput(input: {
  LinkedContactIds?: string[];
  Stakeholders?: Activity["Stakeholders"];
  primaryContactUuid?: string | null;
}): Promise<string[]> {
  const rawCodes = new Set<string>();
  if (input.primaryContactUuid) rawCodes.add(input.primaryContactUuid);
  for (const id of input.LinkedContactIds ?? []) {
    if (id && id.trim()) rawCodes.add(id.trim());
  }
  for (const s of input.Stakeholders ?? []) {
    if (s.contactId && s.contactId.trim()) rawCodes.add(s.contactId.trim());
  }
  const uuids = new Set<string>();
  for (const code of rawCodes) {
    const resolved = await resolveContactUuid(code);
    if (resolved) uuids.add(resolved.id);
  }
  return [...uuids];
}

async function collectCompanyUuidsFromInput(input: {
  ExplicitCompanyIds?: string[];
  primaryCompanyUuid?: string | null;
}): Promise<string[]> {
  const uuids = new Set<string>();
  if (input.primaryCompanyUuid) uuids.add(input.primaryCompanyUuid);
  for (const code of input.ExplicitCompanyIds ?? []) {
    if (!code || !code.trim()) continue;
    const resolved = await resolveCompanyUuid(code);
    if (resolved) uuids.add(resolved.id);
  }
  return [...uuids];
}

async function resolveLinks(input: CreateActivityInput) {
  const prisma = getPrisma();
  let companyLookup = input.Company ?? null;
  let contactLookup = input.Contact ?? null;
  let dealLookup = input.Deal ?? null;
  let companyId: string | null = null;
  let contactId: string | null = null;
  let opportunityId: string | null = null;

  if (companyLookup && "CompanyID" in companyLookup) {
    const company = await resolveCompanyUuid(companyLookup.CompanyID);
    companyLookup = company ? { Id: stableNumericId(company.id), Title: company.name } : null;
    companyId = company?.id ?? null;
  } else if (companyLookup && "Title" in companyLookup && companyLookup.Title) {
    const company = await prisma.company.findFirst({
      where: { name: companyLookup.Title },
      select: { id: true },
    });
    companyId = company?.id ?? null;
  }

  if (contactLookup && "ContactID" in contactLookup) {
    const contact = await resolveContactUuid(contactLookup.ContactID);
    if (contact) {
      contactId = contact.id;
      const title =
        contact.fullName?.trim() || `${contact.firstName ?? ""} ${contact.lastName ?? ""}`.trim() || "Contact";
      contactLookup = { Id: stableNumericId(contact.id), Title: title };
      if (!companyId && contact.company) {
        companyId = contact.company.id;
        companyLookup = { Id: stableNumericId(contact.company.id), Title: contact.company.name };
      }
    } else {
      contactLookup = null;
    }
  }

  if (dealLookup && "DealID" in dealLookup) {
    const code = dealLookup.DealID;
    const opportunity = await prisma.opportunity.findFirst({
      where: { OR: [{ id: code }, { code }] },
      select: { id: true, companyId: true, company: { select: { id: true, name: true } } },
    });
    dealLookup = opportunity ? { Id: 0, Title: opportunity.id } : null;
    opportunityId = opportunity?.id ?? null;
    if (!companyId && opportunity?.company) {
      companyId = opportunity.company.id;
      companyLookup = { Id: stableNumericId(opportunity.company.id), Title: opportunity.company.name };
    }
  } else if (dealLookup && "Title" in dealLookup && dealLookup.Title) {
    const opportunity = await prisma.opportunity.findFirst({
      where: { OR: [{ id: dealLookup.Title }, { code: dealLookup.Title }] },
      select: { id: true },
    });
    opportunityId = opportunity?.id ?? null;
  }

  const projectId = await resolveProjectUuid(input.ProjectId);

  return {
    companyLookup: companyLookup as Activity["Company"],
    contactLookup: contactLookup as Activity["Contact"],
    dealLookup: dealLookup as Activity["Deal"],
    companyId,
    contactId,
    opportunityId,
    projectId,
  };
}

export async function listActivities(): Promise<Activity[]> {
  if (!isPrismaActivityStore()) return readJsonActivities();
  try {
    const rows = await getPrisma().activity.findMany({
      select: rowSelect,
      orderBy: [{ startDate: "desc" }, { seq: "desc" }],
    });
    return rows.map(rowToActivity);
  } catch (error) {
    if (!shouldFallbackToJsonPortfolio()) throw error;
    console.warn(
      "[activity-store] Prisma activities unavailable; using JSON fallback",
      error instanceof Error ? error.message : error,
    );
    return readJsonActivities();
  }
}

/**
 * Indexed scoped query for a Contact 360: all activities linked via ActivityContact
 * (excluding manual_excluded).
 */
export async function listActivitiesForContact(contactIdOrTrackingId: string): Promise<Activity[]> {
  if (!isPrismaActivityStore()) return readJsonActivities();
  const contact = await resolveContactUuid(contactIdOrTrackingId);
  if (!contact) return [];
  const rows = await getPrisma().activity.findMany({
    where: {
      contactLinks: {
        some: {
          contactId: contact.id,
          source: { not: "manual_excluded" },
        },
      },
    },
    select: rowSelect,
    orderBy: [{ startDate: "desc" }, { seq: "desc" }],
  });
  return rows.map(rowToActivity);
}

/**
 * Indexed 4-way union query for a Company 360:
 * 1. legacy Activity.companyId
 * 2. explicit ActivityCompany join row
 * 3. derived via ActivityContact (non-excluded) -> Contact.companyId
 * 4. derived via Activity.opportunity -> Opportunity.companyId
 */
export async function listActivitiesForCompany(companyIdOrCode: string): Promise<Activity[]> {
  if (!isPrismaActivityStore()) return readJsonActivities();
  const company = await resolveCompanyUuid(companyIdOrCode);
  if (!company) return [];
  const rows = await getPrisma().activity.findMany({
    where: {
      OR: [
        { companyId: company.id },
        { companyLinks: { some: { companyId: company.id } } },
        {
          contactLinks: {
            some: {
              source: { not: "manual_excluded" },
              contact: { companyId: company.id },
            },
          },
        },
        { opportunity: { companyId: company.id } },
      ],
    },
    select: rowSelect,
    orderBy: [{ startDate: "desc" }, { seq: "desc" }],
  });
  return rows.map(rowToActivity);
}

export async function listActivitiesForOpportunity(opportunityIdOrCode: string): Promise<Activity[]> {
  if (!isPrismaActivityStore()) return readJsonActivities();
  const opp = await getPrisma().opportunity.findFirst({
    where: { OR: [{ id: opportunityIdOrCode }, { code: opportunityIdOrCode }] },
    select: { id: true },
  });
  if (!opp) return [];
  const rows = await getPrisma().activity.findMany({
    where: { opportunityId: opp.id },
    select: rowSelect,
    orderBy: [{ startDate: "desc" }, { seq: "desc" }],
  });
  return rows.map(rowToActivity);
}

export async function listActivitiesForProject(projectId: string): Promise<Activity[]> {
  if (!isPrismaActivityStore()) return readJsonActivities();
  const rows = await getPrisma().activity.findMany({
    where: { projectId },
    select: rowSelect,
    orderBy: [{ startDate: "desc" }, { seq: "desc" }],
  });
  return rows.map(rowToActivity);
}

export async function getActivityPrismaId(id: string | number): Promise<string | null> {
  if (!isPrismaActivityStore()) return null;
  const seq = seqFromId(id);
  const row = await getPrisma().activity.findFirst({
    where: seq != null ? { seq } : { id: String(id) },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function getActivity(id: string | number): Promise<Activity | undefined> {
  if (!isPrismaActivityStore()) {
    const rows = await readJsonActivities();
    return rows.find((a) => a.ActivityID === String(id) || String(a.id) === String(id));
  }
  const seq = seqFromId(id);
  const row = await getPrisma().activity.findFirst({
    where: seq != null ? { seq } : { id: String(id) },
    select: rowSelect,
  });
  return row ? rowToActivity(row) : undefined;
}

export async function createActivityRecord(input: CreateActivityInput): Promise<Activity> {
  if (!isPrismaActivityStore()) {
    const created = await createJsonActivity(input);
    await notifyAssignment(null, created);
    await notifyShare(null, created);
    return created;
  }

  const links = await resolveLinks(input);
  const record: Activity = {
    id: 0,
    ActivityID: "",
    ActivityType: input.ActivityType,
    ActivityDate: input.ActivityDate,
    ActivityEndDate: input.ActivityEndDate,
    Subject: input.Subject,
    ActivityDescription: input.ActivityDescription,
    Summary: input.Summary,
    KeyDecisions: input.KeyDecisions ?? [],
    AgreedActions: input.AgreedActions ?? [],
    Risks: input.Risks ?? [],
    LinkedDocuments: input.LinkedDocuments ?? [],
    LinkedDeals: input.LinkedDeals ?? [],
    LinkedContacts: input.LinkedContacts ?? [],
    Stakeholders: input.Stakeholders ?? [],
    SharedWith: input.SharedWith ?? [],
    SmartAssistAssessment: input.SmartAssistAssessment,
    Company: links.companyLookup,
    Contact: links.contactLookup,
    Deal: links.dealLookup,
    ProjectId: input.ProjectId?.trim() || null,
    ProjectName: input.ProjectName?.trim() || null,
    ActivityOwner: input.ActivityOwner ?? null,
    ActionRequired: input.ActionRequired,
    NextAction: input.NextAction,
    NextActionDate: input.NextActionDate,
    ActionStatus: input.ActionStatus,
    ActionOutcome: input.ActionOutcome,
    DurationMinutes: input.DurationMinutes,
    Priority: input.Priority,
    M365Targets: input.M365Targets,
    OutlookMessageId: input.OutlookMessageId,
    OutlookConversationId: input.OutlookConversationId,
    ReconciledFromOutlook: input.ReconciledFromOutlook,
    EventDetails: input.EventDetails ?? null,
    IsAiProposed: input.IsAiProposed ?? false,
    SlotProposal: input.SlotProposal ?? null,
  };

  const contactUuids = await collectContactUuidsFromInput({
    LinkedContactIds: input.LinkedContactIds,
    Stakeholders: input.Stakeholders,
    primaryContactUuid: links.contactId,
  });
  const companyUuids = await collectCompanyUuidsFromInput({
    ExplicitCompanyIds: input.ExplicitCompanyIds,
    primaryCompanyUuid: links.companyId,
  });

  const row = await getPrisma().activity.create({
    data: {
      ...columnsFromActivity(record),
      companyId: links.companyId,
      opportunityId: links.opportunityId,
      projectId: links.projectId,
      ...(contactUuids.length > 0
        ? {
            contactLinks: {
              create: contactUuids.map((cid) => ({
                contactId: cid,
                source: "manual_added",
              })),
            },
          }
        : {}),
      ...(companyUuids.length > 0
        ? {
            companyLinks: {
              create: companyUuids.map((compId) => ({
                companyId: compId,
              })),
            },
          }
        : {}),
    },
    select: rowSelect,
  });
  const created = rowToActivity(row);
  await notifyAssignment(null, created);
  await notifyShare(null, created);
  return created;
}

async function notifyAssignment(previous: Activity | null, next: Activity): Promise<void> {
  const after = next.ActivityOwner;
  if (!after?.Id) return;
  try {
    await notifyActivityAssigned({
      activityId: next.ActivityID,
      subject: next.Subject || "Activity",
      assigneeId: after.Id,
      assigneeTitle: after.Title,
      assigneeEmail: after.Email ?? null,
      previousOwnerId: previous?.ActivityOwner?.Id ?? null,
      companyName: next.Company?.Title ?? next.ProjectName ?? null,
      dueDate: next.NextActionDate ?? null,
      assignerTitle: previous?.ActivityOwner?.Title ?? null,
    });
  } catch (error) {
    console.warn(
      "[activity] assign notify failed",
      error instanceof Error ? error.message : error,
    );
  }
}

async function notifyShare(previous: Activity | null, next: Activity): Promise<void> {
  if (next.ActivityType !== "Task") return;
  try {
    const { notifyTaskShared } = await import("@/lib/notifications/living-signals");
    await notifyTaskShared({
      activityId: next.ActivityID,
      subject: next.Subject || "Task",
      previousShared: previous?.SharedWith ?? [],
      nextShared: next.SharedWith ?? [],
      companyName: next.Company?.Title ?? next.ProjectName ?? null,
    });
  } catch (error) {
    console.warn(
      "[activity] share notify failed",
      error instanceof Error ? error.message : error,
    );
  }
}

export async function deleteActivityRecord(id: string | number): Promise<void> {
  if (!isPrismaActivityStore()) {
    await deleteJsonActivity(String(id));
    return;
  }
  const prisma = getPrisma();
  const seq = seqFromId(id);
  const existing = await prisma.activity.findFirst({
    where: seq != null ? { seq } : { id: String(id) },
    select: { id: true },
  });
  if (!existing) throw new Error(`Activity not found: ${id}`);
  await prisma.activity.delete({ where: { id: existing.id } });
}

export async function updateActivityRecord(
  id: string | number,
  patch: UpdateActivityInput,
): Promise<Activity> {
  if (!isPrismaActivityStore()) {
    const current = await getActivity(id);
    const updated = await updateJsonActivity(String(id), patch);
    if (current) {
      await notifyAssignment(current, updated);
      await notifyShare(current, updated);
    }
    return updated;
  }

  const prisma = getPrisma();
  const seq = seqFromId(id);
  const existing = await prisma.activity.findFirst({
    where: seq != null ? { seq } : { id: String(id) },
    select: rowSelect,
  });
  if (!existing) throw new Error(`Activity not found: ${id}`);

  const current = rowToActivity(existing);
  const merged: Activity = { ...current, ...patch, id: current.id, ActivityID: current.ActivityID };

  let companyId = existing.companyId;
  let opportunityId = existing.opportunityId;
  let projectId = existing.projectId;
  let resolvedPrimaryContactUuid: string | null = null;
  if ("Company" in patch) {
    if (patch.Company && "CompanyID" in patch.Company) {
      const links = await resolveLinks({ ...patch, Company: patch.Company } as CreateActivityInput);
      companyId = links.companyId;
      merged.Company = links.companyLookup;
    } else if (patch.Company === null) {
      companyId = null;
      merged.Company = null;
    }
  }
  if ("Deal" in patch) {
    if (patch.Deal && "DealID" in patch.Deal) {
      const links = await resolveLinks({ ...patch, Deal: patch.Deal } as CreateActivityInput);
      opportunityId = links.opportunityId;
      merged.Deal = links.dealLookup;
    } else if (patch.Deal === null) {
      opportunityId = null;
      merged.Deal = null;
    }
  }
  if ("Contact" in patch) {
    if (patch.Contact && "ContactID" in patch.Contact) {
      const links = await resolveLinks({ ...patch, Contact: patch.Contact } as CreateActivityInput);
      merged.Contact = links.contactLookup;
      resolvedPrimaryContactUuid = links.contactId;
    } else if (patch.Contact === null) {
      merged.Contact = null;
    }
  }
  if ("ProjectId" in patch) {
    projectId = await resolveProjectUuid(patch.ProjectId);
  }

  const shouldSyncContacts =
    "LinkedContactIds" in patch || "Stakeholders" in patch || "Contact" in patch;
  const shouldSyncCompanies = "ExplicitCompanyIds" in patch || "Company" in patch;

  const desiredContactUuids = shouldSyncContacts
    ? await collectContactUuidsFromInput({
        LinkedContactIds:
          "LinkedContactIds" in patch ? patch.LinkedContactIds : merged.LinkedContactIds,
        Stakeholders:
          "Stakeholders" in patch ? patch.Stakeholders : undefined,
        primaryContactUuid: resolvedPrimaryContactUuid,
      })
    : null;

  const desiredCompanyUuids = shouldSyncCompanies
    ? await collectCompanyUuidsFromInput({
        ExplicitCompanyIds:
          "ExplicitCompanyIds" in patch ? patch.ExplicitCompanyIds : merged.ExplicitCompanyIds,
        primaryCompanyUuid: companyId,
      })
    : null;

  const row = await prisma.$transaction(async (tx) => {
    if (desiredContactUuids !== null) {
      const desiredSet = new Set(desiredContactUuids);
      const existingLinks = existing.contactLinks ?? [];
      const existingByContact = new Map(existingLinks.map((l) => [l.contactId, l]));

      for (const cid of desiredSet) {
        const prev = existingByContact.get(cid);
        if (!prev) {
          await tx.activityContact.create({
            data: { activityId: existing.id, contactId: cid, source: "manual_added" },
          });
        } else if (prev.source === "manual_excluded") {
          await tx.activityContact.update({
            where: { activityId_contactId: { activityId: existing.id, contactId: cid } },
            data: { source: "manual_added" },
          });
        }
      }
      for (const prev of existingLinks) {
        if (!desiredSet.has(prev.contactId) && prev.source !== "manual_excluded") {
          if (prev.source === "outlook_matched") {
            // Preserve explicit user exclusion so future Outlook refreshes do not re-add it.
            await tx.activityContact.update({
              where: {
                activityId_contactId: { activityId: existing.id, contactId: prev.contactId },
              },
              data: { source: "manual_excluded" },
            });
          } else {
            await tx.activityContact.delete({
              where: {
                activityId_contactId: { activityId: existing.id, contactId: prev.contactId },
              },
            });
          }
        }
      }
    }

    if (desiredCompanyUuids !== null) {
      const desiredSet = new Set(desiredCompanyUuids);
      const existingCompanyIds = new Set((existing.companyLinks ?? []).map((l) => l.companyId));
      for (const compId of desiredSet) {
        if (!existingCompanyIds.has(compId)) {
          await tx.activityCompany.create({
            data: { activityId: existing.id, companyId: compId },
          });
        }
      }
      for (const compId of existingCompanyIds) {
        if (!desiredSet.has(compId)) {
          await tx.activityCompany.delete({
            where: { activityId_companyId: { activityId: existing.id, companyId: compId } },
          });
        }
      }
    }

    return tx.activity.update({
      where: { id: existing.id },
      data: { ...columnsFromActivity(merged), companyId, opportunityId, projectId },
      select: rowSelect,
    });
  });
  const updated = rowToActivity(row);
  await notifyAssignment(current, updated);
  await notifyShare(current, updated);
  return updated;
}
