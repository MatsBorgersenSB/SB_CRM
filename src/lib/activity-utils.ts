import { formatShortDate, formatTime } from "@/lib/regional-format-preference";
import type { Company } from "@/types/company";
import type { Contact } from "@/types/contact";
import type { PipelineRow } from "@/types/pipeline";
import type { Activity, ActivityFilters } from "@/types/activity";
import { EMPTY_ACTIVITY_FILTERS } from "@/types/activity";

export type ActivityDateGroup =
  | "Upcoming"
  | "Today"
  | "Yesterday"
  | "Last 7 Days"
  | "Last Month"
  | "Older";

export type GroupedActivities = {
  label: ActivityDateGroup;
  activities: Activity[];
};

export type ActivityIntelligence = {
  openFollowUps: number;
  overdueFollowUps: number;
  upcomingActions: Activity[];
  mostActiveCompanies: { companyId: string; companyName: string; count: number }[];
  mostActiveDeals: { dealId: string; dealName: string; count: number }[];
};

function parseActivityDate(value: string): Date {
  const normalized = value.includes("T") ? value : value.replace(" ", "T");
  return new Date(normalized);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatActivityDateTime(value: string, endDateValue?: string): string {
  const date = parseActivityDate(value);
  const now = new Date();
  const today = startOfDay(now);
  const activityDay = startOfDay(date);

  if (endDateValue) {
    const endDate = parseActivityDate(endDateValue);
    if (!Number.isNaN(endDate.getTime())) {
      const endDay = startOfDay(endDate);
      if (endDay.getTime() > activityDay.getTime()) {
        return `${formatShortDate(date)} – ${formatShortDate(endDate)}`;
      }
    }
  }

  const time = formatTime(date);

  if (activityDay.getTime() === today.getTime()) return `Today ${time}`;

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (activityDay.getTime() === yesterday.getTime()) return `Yesterday ${time}`;

  const datePart = formatShortDate(date);

  return `${datePart} ${time}`;
}

export function formatDueDate(value: string): string {
  if (!value) return "";
  return formatShortDate(new Date(value));
}

export function getActivityDateGroup(value: string): ActivityDateGroup {
  const date = startOfDay(parseActivityDate(value));
  const now = startOfDay(new Date());
  const diffDays = Math.floor((now.getTime() - date.getTime()) / 86_400_000);

  if (diffDays < 0) return "Upcoming";
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Last 7 Days";
  if (diffDays <= 30) return "Last Month";
  return "Older";
}

const GROUP_ORDER: ActivityDateGroup[] = [
  "Upcoming",
  "Today",
  "Yesterday",
  "Last 7 Days",
  "Last Month",
  "Older",
];

export function groupActivitiesByDate(activities: Activity[]): GroupedActivities[] {
  const buckets = new Map<ActivityDateGroup, Activity[]>();

  for (const group of GROUP_ORDER) {
    buckets.set(group, []);
  }

  const sorted = [...activities].sort(
    (a, b) =>
      parseActivityDate(b.ActivityDate).getTime() -
      parseActivityDate(a.ActivityDate).getTime(),
  );

  for (const activity of sorted) {
    buckets.get(getActivityDateGroup(activity.ActivityDate))!.push(activity);
  }

  return GROUP_ORDER.flatMap((label) => {
    const items = buckets.get(label)!;
    return items.length > 0 ? [{ label, activities: items }] : [];
  });
}

export function isFollowUpOverdue(activity: Activity): boolean {
  if (!activity.ActionRequired || !activity.NextActionDate) return false;
  if (activity.ActionStatus === "Completed" || activity.ActionStatus === "Cancelled") {
    return false;
  }
  return (
    startOfDay(new Date(activity.NextActionDate)).getTime() <
    startOfDay(new Date()).getTime()
  );
}

export function isFollowUpOpen(activity: Activity): boolean {
  return (
    activity.ActionRequired &&
    activity.ActionStatus !== "Completed" &&
    activity.ActionStatus !== "Cancelled"
  );
}

function contactDisplayNameFromParts(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.trim();
}

function contactNameCandidates(
  contact?: Pick<Contact, "FirstName" | "LastName" | "Title" | "id">,
): string[] {
  if (!contact) return [];
  const names = new Set<string>();
  const title = contact.Title?.trim();
  const full = contactDisplayNameFromParts(contact.FirstName, contact.LastName);
  if (title) names.add(title.toLowerCase());
  if (full) names.add(full.toLowerCase());
  return [...names];
}

function labelMatchesContact(
  raw: string | undefined,
  contactId: string,
  contact?: Pick<Contact, "FirstName" | "LastName" | "Title" | "id">,
  nameCandidates?: string[],
): boolean {
  const value = raw?.trim() ?? "";
  if (!value) return false;
  if (value === contactId) return true;
  if (contact && String(contact.id) === value) return true;
  if (value.includes(contactId)) return true;
  const lower = value.toLowerCase();
  const names = nameCandidates ?? contactNameCandidates(contact);
  return names.includes(lower);
}

/** Match activities linked by canonical LinkedContactIds, primary Contact, Stakeholders, or LinkedContacts. */
export function activityMatchesContact(
  activity: Activity,
  contactId: string,
  contact?: Pick<Contact, "FirstName" | "LastName" | "Title" | "id">,
): boolean {
  if (activity.LinkedContactIds?.some((id) => id === contactId)) {
    return true;
  }

  const names = contactNameCandidates(contact);

  if (labelMatchesContact(activity.Contact?.Title, contactId, contact, names)) {
    return true;
  }

  for (const person of activity.Stakeholders ?? []) {
    if (person.contactId?.trim() && labelMatchesContact(person.contactId, contactId, contact, names)) {
      return true;
    }
    if (labelMatchesContact(person.name, contactId, contact, names)) {
      return true;
    }
  }

  for (const linked of activity.LinkedContacts ?? []) {
    if (contact && linked.Id > 0 && linked.Id === contact.id) return true;
    if (labelMatchesContact(linked.Title, contactId, contact, names)) {
      return true;
    }
  }

  return false;
}

export type EntityActivityBuckets = {
  openTasks: Activity[];
  upcoming: Activity[];
  completed: Activity[];
  overdueCount: number;
  nextUpcoming: Activity | null;
};

const SCHEDULED_ACTIVITY_TYPES: ReadonlySet<Activity["ActivityType"]> = new Set([
  "Meeting",
  "Teams Meeting",
  "Site Visit",
  "Commercial Review",
  "Technical Review",
  "Tradeshow",
  "Seminar",
]);

function activityTimestampMs(value: string | undefined): number {
  if (!value) return Number.NaN;
  const ms = parseActivityDate(value).getTime();
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/**
 * Partition an entity's activities for instant Contact/Company 360 overview:
 * - openTasks: open Tasks, open follow-up commitments, and overdue/active unscheduled items
 * - upcoming: active scheduled meetings/visits/events from today onward (soonest first)
 * - completed: completed or cancelled interactions (newest first)
 */
export function partitionEntityActivities(
  activities: Activity[],
  now = new Date(),
): EntityActivityBuckets {
  const todayStartMs = startOfDay(now).getTime();
  const openTasks: Activity[] = [];
  const upcoming: Activity[] = [];
  const completed: Activity[] = [];

  for (const activity of activities) {
    if (activity.ActionStatus === "Completed" || activity.ActionStatus === "Cancelled") {
      completed.push(activity);
      continue;
    }

    const startMs = activityTimestampMs(activity.ActivityDate);
    const isScheduledType = SCHEDULED_ACTIVITY_TYPES.has(activity.ActivityType);
    const isFutureOrToday = Number.isFinite(startMs) && startMs >= todayStartMs;

    if (isScheduledType && isFutureOrToday) {
      upcoming.push(activity);
      if (activity.ActionRequired && activity.NextAction?.trim()) {
        openTasks.push(activity);
      }
      continue;
    }

    if (activity.ActivityType !== "Task" && isFutureOrToday && !activity.ActionRequired) {
      upcoming.push(activity);
      continue;
    }

    openTasks.push(activity);
  }

  openTasks.sort((a, b) => {
    const aOverdue = isFollowUpOverdue(a) ? 0 : 1;
    const bOverdue = isFollowUpOverdue(b) ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    const aDue = activityTimestampMs(a.NextActionDate || a.ActivityDate);
    const bDue = activityTimestampMs(b.NextActionDate || b.ActivityDate);
    if (Number.isFinite(aDue) && Number.isFinite(bDue) && aDue !== bDue) {
      return aDue - bDue;
    }
    return activityTimestampMs(b.ActivityDate) - activityTimestampMs(a.ActivityDate);
  });

  upcoming.sort((a, b) => {
    const aMs = activityTimestampMs(a.ActivityDate);
    const bMs = activityTimestampMs(b.ActivityDate);
    if (!Number.isFinite(aMs)) return 1;
    if (!Number.isFinite(bMs)) return -1;
    return aMs - bMs;
  });

  completed.sort((a, b) => {
    const aMs = activityTimestampMs(a.ActivityDate);
    const bMs = activityTimestampMs(b.ActivityDate);
    if (!Number.isFinite(aMs)) return 1;
    if (!Number.isFinite(bMs)) return -1;
    return bMs - aMs;
  });

  const overdueCount = openTasks.filter((item) => {
    if (isFollowUpOverdue(item)) return true;
    const ms = activityTimestampMs(item.NextActionDate || item.ActivityDate);
    return Number.isFinite(ms) && ms < todayStartMs;
  }).length;

  return {
    openTasks,
    upcoming,
    completed,
    overdueCount,
    nextUpcoming: upcoming[0] ?? null,
  };
}

/**
 * Resolve an activity's company lookup against the live company registry.
 * Reality First: returns undefined when the referenced company no longer exists.
 */
export function resolveActivityCompany(
  activity: Activity,
  companies: Company[],
): Company | undefined {
  const ref = activity.Company;
  if (!ref) return undefined;

  return companies.find((record) => {
    if ("CompanyID" in ref && typeof ref.CompanyID === "string" && ref.CompanyID) {
      return record.CompanyID === ref.CompanyID;
    }
    if ("Id" in ref && typeof ref.Id === "number") {
      return record.id === ref.Id || record.Title === ref.Title;
    }
    return record.Title === ref.Title;
  });
}

export function matchesCompany(
  activity: Activity,
  companyId: string,
  companies: Company[],
): boolean {
  const company = companies.find(
    (c) => c.CompanyID === companyId || c.Title === companyId,
  );
  if (!company) {
    if (activity.Company?.Title === companyId) return true;
    if (activity.ExplicitCompanyIds?.includes(companyId)) return true;
    if (activity.DerivedCompanyIds?.includes(companyId)) return true;
    return false;
  }

  if (activity.Company?.Title === company.Title) return true;
  if (
    activity.ExplicitCompanyIds?.some(
      (id) => id === company.CompanyID || id === company.Title,
    )
  ) {
    return true;
  }
  if (
    activity.DerivedCompanyIds?.some(
      (id) => id === company.CompanyID || id === company.Title,
    )
  ) {
    return true;
  }

  const contactIds = new Set<string>();
  const contactNumericIds = new Set<number>();
  const contactNames = new Set<string>();
  for (const c of company.contacts) {
    if (c.ContactID) contactIds.add(c.ContactID);
    if (c.id > 0) contactNumericIds.add(c.id);
    const full = `${c.FirstName} ${c.LastName}`.trim();
    if (full) contactNames.add(full.toLowerCase());
    if (c.Title?.trim()) contactNames.add(c.Title.trim().toLowerCase());
  }

  for (const linkedId of activity.LinkedContactIds ?? []) {
    if (contactIds.has(linkedId)) return true;
  }

  if (activity.Contact?.Title) {
    const title = activity.Contact.Title.trim();
    if (contactIds.has(title) || contactNames.has(title.toLowerCase())) return true;
  }

  for (const stakeholder of activity.Stakeholders ?? []) {
    const cid = stakeholder.contactId?.trim();
    if (cid && contactIds.has(cid)) return true;
    const name = stakeholder.name?.trim().toLowerCase();
    if (name && contactNames.has(name)) return true;
  }

  for (const linked of activity.LinkedContacts ?? []) {
    if (linked.Id > 0 && contactNumericIds.has(linked.Id)) return true;
    const title = linked.Title?.trim();
    if (title && (contactIds.has(title) || contactNames.has(title.toLowerCase()))) {
      return true;
    }
  }

  return false;
}

export type LiveEntityScope = {
  companies: Company[];
  pipelines?: PipelineRow[];
  /** Live project workspace IDs — when provided, ProjectId refs must resolve. */
  projectIds?: ReadonlySet<string>;
  /**
   * Drop activities that link to no company, deal, or project. Only for the
   * seed JSON store; real (Prisma) activities may legitimately be unlinked,
   * e.g. a personal task.
   */
  dropUnlinked?: boolean;
};

/**
 * Drop activities whose company / deal / project references are not in the
 * live registries. Used by Focus and attention so seed/orphan rows cannot
 * surface as My Attention or Co-Pilot work.
 */
export function filterActivitiesToLiveEntities(
  activities: Activity[],
  scope: LiveEntityScope,
): Activity[] {
  const { companies } = scope;
  const dealIds = scope.pipelines
    ? new Set(scope.pipelines.map((pipeline) => pipeline.id))
    : null;
  const projectIds = scope.projectIds ?? null;

  return activities.filter((activity) => {
    if (activity.Company) {
      if (!resolveActivityCompany(activity, companies)) return false;
    } else if (scope.dropUnlinked) {
      const dealTitle = activity.Deal?.Title?.trim();
      const hasLiveDeal = Boolean(dealTitle && dealIds?.has(dealTitle));
      const hasLiveProject = Boolean(
        activity.ProjectId?.trim() && projectIds?.has(activity.ProjectId.trim()),
      );
      // Unlinked seed/orphan rows with no live company, deal, or project.
      if (!hasLiveDeal && !hasLiveProject) return false;
    }

    const dealRef = activity.Deal?.Title?.trim();
    if (dealIds && dealRef && !dealIds.has(dealRef)) return false;

    const projectRef = activity.ProjectId?.trim();
    if (projectIds && projectRef && !projectIds.has(projectRef)) return false;

    return true;
  });
}

export function filterActivities(
  activities: Activity[],
  filters: ActivityFilters = EMPTY_ACTIVITY_FILTERS,
  companies: Company[] = [],
): Activity[] {
  const search = filters.search.trim().toLowerCase();

  return activities.filter((activity) => {
    if (search) {
      const haystack = [
        activity.Subject,
        activity.Summary,
        activity.ActivityDescription,
        activity.Company?.Title,
        activity.Contact?.Title,
        activity.Deal?.Title,
        activity.ActivityOwner?.Title,
        activity.NextAction,
        ...(activity.KeyDecisions ?? []),
        ...(activity.AgreedActions ?? []).map((a) => a.text),
        ...(activity.Risks ?? []),
        ...(activity.LinkedDocuments ?? []).map((d) => d.Title),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(search)) return false;
    }

    if (filters.companyId && !matchesCompany(activity, filters.companyId, companies)) {
      return false;
    }

    if (filters.contactId) {
      if (!activityMatchesContact(activity, filters.contactId)) {
        return false;
      }
    }

    if (filters.dealId && activity.Deal?.Title !== filters.dealId) return false;
    if (filters.activityType && activity.ActivityType !== filters.activityType) {
      return false;
    }
    if (
      filters.ownerId &&
      activity.ActivityOwner?.Title !== filters.ownerId &&
      String(activity.ActivityOwner?.Id) !== filters.ownerId
    ) {
      return false;
    }
    if (filters.status && activity.ActionStatus !== filters.status) return false;

    if (filters.dateFrom) {
      const from = startOfDay(new Date(filters.dateFrom));
      if (parseActivityDate(activity.ActivityDate) < from) return false;
    }
    if (filters.dateTo) {
      const to = startOfDay(new Date(filters.dateTo));
      to.setHours(23, 59, 59, 999);
      if (parseActivityDate(activity.ActivityDate) > to) return false;
    }

    return true;
  });
}

export function getActivitiesForContact(
  activities: Activity[],
  contactId: string,
  contact?: Pick<Contact, "FirstName" | "LastName" | "Title" | "id">,
): Activity[] {
  return activities
    .filter((activity) => activityMatchesContact(activity, contactId, contact))
    .sort(
      (a, b) =>
        parseActivityDate(b.ActivityDate).getTime() -
        parseActivityDate(a.ActivityDate).getTime(),
    );
}

export function getActivitiesForCompany(
  activities: Activity[],
  company: Pick<Company, "CompanyID" | "Title" | "contacts">,
): Activity[] {
  return filterActivities(activities, { ...EMPTY_ACTIVITY_FILTERS, companyId: company.CompanyID }, [
    company as Company,
  ]);
}

export function getActivitiesForDeal(
  activities: Activity[],
  dealId: string,
): Activity[] {
  return getActivitiesForDealId(activities, dealId);
}

function getActivitiesForDealId(activities: Activity[], dealId: string): Activity[] {
  return activities
    .filter((a) => a.Deal?.Title === dealId)
    .sort(
      (a, b) =>
        parseActivityDate(b.ActivityDate).getTime() -
        parseActivityDate(a.ActivityDate).getTime(),
    );
}

export function getActivitiesForProject(
  activities: Activity[],
  projectId: string,
  options?: { linkedDealId?: string | null },
): Activity[] {
  const id = projectId.trim();
  if (!id) return [];
  const linkedDealId = options?.linkedDealId?.trim() || "";
  return activities
    .filter((a) => {
      if (a.ProjectId === id) return true;
      // Legacy: project pages previously scoped by linked opportunity only.
      if (!a.ProjectId && linkedDealId && a.Deal?.Title === linkedDealId) return true;
      return false;
    })
    .sort(
      (a, b) =>
        parseActivityDate(b.ActivityDate).getTime() -
        parseActivityDate(a.ActivityDate).getTime(),
    );
}

export function computeActivityIntelligence(
  activities: Activity[],
  pipelines: PipelineRow[],
): ActivityIntelligence {
  const openFollowUps = activities.filter(isFollowUpOpen).length;
  const overdueFollowUps = activities.filter(isFollowUpOverdue).length;

  const toNextActionSortTime = (raw: string | undefined): number => {
    if (!raw?.trim()) return Number.MAX_SAFE_INTEGER;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
  };

  const upcomingActions = activities
    .filter(isFollowUpOpen)
    .sort(
      (a, b) =>
        toNextActionSortTime(a.NextActionDate) -
        toNextActionSortTime(b.NextActionDate),
    )
    .slice(0, 5);

  const companyCounts = new Map<string, { name: string; count: number }>();
  for (const activity of activities) {
    const key = activity.Company?.Title ?? "Unknown";
    const current = companyCounts.get(key) ?? { name: key, count: 0 };
    current.count += 1;
    companyCounts.set(key, current);
  }

  const mostActiveCompanies = Array.from(companyCounts.entries())
    .map(([companyId, { name, count }]) => ({
      companyId,
      companyName: name,
      count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const dealCounts = new Map<string, number>();
  for (const activity of activities) {
    if (!activity.Deal?.Title) continue;
    dealCounts.set(
      activity.Deal.Title,
      (dealCounts.get(activity.Deal.Title) ?? 0) + 1,
    );
  }

  const mostActiveDeals = Array.from(dealCounts.entries())
    .map(([dealId, count]) => {
      const pipeline = pipelines.find((p) => p.id === dealId);
      return {
        dealId,
        dealName: pipeline?.assetName ?? dealId,
        count,
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    openFollowUps,
    overdueFollowUps,
    upcomingActions,
    mostActiveCompanies,
    mostActiveDeals,
  };
}

/** @deprecated Use getActivitiesForContact from activity-utils */
export function getInteractionsForContact(
  activities: Activity[],
  contactId: string,
): Activity[] {
  return getActivitiesForContact(activities, contactId);
}
