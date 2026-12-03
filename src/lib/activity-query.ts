import {
  ACTION_STATUSES,
  ACTIVITY_PRIORITIES,
  ACTIVITY_TYPES,
  type ActionOutcome,
  type ActionStatus,
  type Activity,
  type ActivityPriority,
  type ActivityType,
} from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { FilterSummaryChip } from "@/types/workspace-filters";
import {
  buildActivityFocusItem,
  type ActivityIntelligentRow,
} from "@/lib/activity-mission-control";
import {
  activityMatchesContact,
  isFollowUpOpen,
  isFollowUpOverdue,
  resolveActivityCompany,
} from "@/lib/activity-utils";
import {
  isActiveStatus,
  isActivityThisWeek,
  type ActivityUserScope,
} from "@/lib/activity-workspace";
import {
  personMatchesColleague,
  type ColleagueIdentity,
} from "@/lib/colleague-identity";

export type ActivityScope =
  | "all"
  | "focus"
  | "upcoming"
  | "my_work"
  | "all_open"
  | "completed";

export const ACTIVITY_SCOPES: ReadonlyArray<{
  id: ActivityScope;
  label: string;
  description: string;
}> = [
  {
    id: "all",
    label: "All",
    description: "Every activity — open, upcoming, completed, and cancelled.",
  },
  {
    id: "focus",
    label: "Focus",
    description: "Open activities needing attention, overdue, or blocked.",
  },
  {
    id: "upcoming",
    label: "Upcoming",
    description: "Scheduled meetings, calls, and events from today onward.",
  },
  {
    id: "my_work",
    label: "My Work",
    description: "Open activities assigned to or shared with you.",
  },
  {
    id: "all_open",
    label: "All Open",
    description: "All active activities across the team.",
  },
  {
    id: "completed",
    label: "Completed",
    description: "Completed and cancelled activity history.",
  },
];

export type ActivityDateField = "activity" | "due";

export type ActivityDatePreset =
  | ""
  | "overdue"
  | "today"
  | "this_week"
  | "last_7d"
  | "last_30d"
  | "next_30d"
  | "custom";

export const ACTIVITY_DATE_PRESETS: ReadonlyArray<{
  id: Exclude<ActivityDatePreset, "">;
  label: string;
}> = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "this_week", label: "This week" },
  { id: "last_7d", label: "Last 7 days" },
  { id: "last_30d", label: "Last 30 days" },
  { id: "next_30d", label: "Next 30 days" },
  { id: "custom", label: "Custom range" },
];

export type ActivityFlagFilter =
  | "has_risks"
  | "action_required"
  | "ai_proposed"
  | "teams_scheduled"
  | "outlook_reconciled"
  | "has_docs";

export const ACTIVITY_FLAG_OPTIONS: ReadonlyArray<{
  id: ActivityFlagFilter;
  label: string;
}> = [
  { id: "has_risks", label: "Has risks / blockers" },
  { id: "action_required", label: "Action required" },
  { id: "teams_scheduled", label: "Teams meeting scheduled" },
  { id: "outlook_reconciled", label: "Synced from Outlook" },
  { id: "ai_proposed", label: "SmartAssist proposed" },
  { id: "has_docs", label: "Has linked documents" },
];

export type ActivitySortKey =
  | "attention"
  | "activityDate"
  | "dueDate"
  | "subject"
  | "company"
  | "type"
  | "status"
  | "priority"
  | "owner"
  | "activityId";

export type ActivitySort = {
  key: ActivitySortKey;
  dir: "asc" | "desc";
};

export type ActivityGroupBy = "none" | "date" | "company" | "status" | "owner";

export const ACTIVITY_GROUP_OPTIONS: ReadonlyArray<{
  id: ActivityGroupBy;
  label: string;
}> = [
  { id: "none", label: "No grouping" },
  { id: "date", label: "Date bucket" },
  { id: "company", label: "Company" },
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
];

export const OWNER_SPECIAL = {
  ME: "__me__",
  SHARED_WITH_ME: "__shared_with_me__",
  UNASSIGNED: "__unassigned__",
} as const;

export const COMPANY_UNLINKED = "__unlinked__";

export type ActivityQueryState = {
  scope: ActivityScope;
  search: string;
  types: ActivityType[];
  statuses: ActionStatus[];
  owners: string[];
  companyId: string;
  dealId: string;
  contactId: string;
  projectId: string;
  dateField: ActivityDateField;
  datePreset: ActivityDatePreset;
  dateFrom: string;
  dateTo: string;
  priorities: ActivityPriority[];
  outcomes: Exclude<ActionOutcome, "">[];
  flags: ActivityFlagFilter[];
  sort: ActivitySort | null;
  groupBy: ActivityGroupBy;
};

export const DEFAULT_ACTIVITY_QUERY: ActivityQueryState = {
  scope: "all",
  search: "",
  types: [],
  statuses: [],
  owners: [],
  companyId: "",
  dealId: "",
  contactId: "",
  projectId: "",
  dateField: "activity",
  datePreset: "",
  dateFrom: "",
  dateTo: "",
  priorities: [],
  outcomes: [],
  flags: [],
  sort: null,
  groupBy: "none",
};

export type ActivityReviewRow = ActivityIntelligentRow & {
  activityId: string;
  companyId: string | null;
  dealId: string | null;
  dealCode: string | null;
  contactLabel: string;
  ownerLabel: string;
  activityDateMs: number;
  dueDateMs: number | null;
  isOverdue: boolean;
  isDueToday: boolean;
  isCancelled: boolean;
  priorityRank: number;
  attentionScore: number;
  summaryText: string;
  riskCount: number;
  linkedDocCount: number;
};

export type ActivityRowGroup = {
  id: string;
  label: string;
  rows: ActivityReviewRow[];
};

const PRIORITY_RANK: Record<ActivityPriority, number> = {
  Urgent: 4,
  High: 3,
  Normal: 2,
  Low: 1,
};

function parseDateSafe(value: string | null | undefined): Date | null {
  if (!value?.trim()) return null;
  const normalized = value.includes("T") ? value : value.replace(" ", "T");
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function endOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function toColleagueScope(
  currentUserName?: string,
  scope?: ActivityUserScope,
): ColleagueIdentity | null {
  if (scope) {
    return {
      id: scope.id,
      email: scope.email,
      title: scope.title ?? currentUserName ?? null,
    };
  }
  if (!currentUserName?.trim()) return null;
  return { title: currentUserName };
}

function computeAttentionScore(row: {
  priority: "urgent" | "high" | "normal";
  activity: Activity;
  isOverdue: boolean;
  isCompleted: boolean;
  isCancelled: boolean;
}): number {
  if (row.isCompleted || row.isCancelled) return -100;
  const base = row.priority === "urgent" ? 300 : row.priority === "high" ? 200 : 100;
  let score = base;
  if (row.activity.Priority === "Urgent") score += 50;
  if (row.activity.Priority === "High") score += 25;
  if (row.isOverdue) score += 100;
  if (row.activity.Risks?.length) score += 40;
  if (row.activity.ActionStatus === "Waiting") score += 30;
  return score;
}

function resolveContactLabel(activity: Activity, companies: Company[]): string {
  const ref = activity.Contact?.Title?.trim();
  if (!ref) {
    const firstStakeholder = activity.Stakeholders?.[0]?.name?.trim();
    return firstStakeholder || "—";
  }
  for (const company of companies) {
    const match = company.contacts.find(
      (c) =>
        c.ContactID === ref ||
        String(c.id) === ref ||
        c.Title === ref ||
        `${c.FirstName} ${c.LastName}`.trim() === ref,
    );
    if (match) {
      return match.Title || `${match.FirstName} ${match.LastName}`.trim() || ref;
    }
  }
  return ref;
}

export function buildActivityReviewRows(
  activities: Activity[],
  companies: Company[],
  pipelines: PipelineRow[],
  now = new Date(),
): ActivityReviewRow[] {
  const todayStart = startOfDay(now).getTime();
  const pipelineById = new Map(pipelines.map((p) => [p.id, p]));

  return activities.map((activity) => {
    const focus = buildActivityFocusItem(activity, pipelines);
    const resolvedCompany = resolveActivityCompany(activity, companies);
    const dealId = activity.Deal?.Title?.trim() || null;
    const pipeline = dealId ? pipelineById.get(dealId) : undefined;
    const activityDate = parseDateSafe(activity.ActivityDate);
    const dueDate = parseDateSafe(activity.NextActionDate);
    const isCompleted = activity.ActionStatus === "Completed";
    const isCancelled = activity.ActionStatus === "Cancelled";
    const isOverdue = isFollowUpOverdue(activity);
    const isDueToday = Boolean(
      dueDate &&
        isFollowUpOpen(activity) &&
        startOfDay(dueDate).getTime() === todayStart,
    );

    return {
      ...focus,
      activityId: activity.ActivityID,
      companyId: resolvedCompany?.CompanyID ?? null,
      companyLabel: resolvedCompany?.Title ?? activity.Company?.Title ?? "—",
      dealId,
      dealCode: dealId,
      dealLabel: pipeline?.assetName ?? dealId ?? "—",
      contactLabel: resolveContactLabel(activity, companies),
      projectLabel: activity.ProjectName?.trim() || activity.ProjectId?.trim() || "—",
      ownerLabel: activity.ActivityOwner?.Title?.trim() || "Unassigned",
      statusLabel: activity.ActionStatus,
      isCompleted,
      isCancelled,
      isOverdue,
      isDueToday,
      activityDateMs: activityDate?.getTime() ?? 0,
      dueDateMs: dueDate?.getTime() ?? null,
      priorityRank: PRIORITY_RANK[activity.Priority ?? "Normal"] ?? 2,
      attentionScore: computeAttentionScore({
        priority: focus.priority,
        activity,
        isOverdue,
        isCompleted,
        isCancelled,
      }),
      summaryText:
        activity.Summary?.trim() || activity.ActivityDescription?.trim() || "",
      riskCount: activity.Risks?.length ?? 0,
      linkedDocCount: activity.LinkedDocuments?.length ?? 0,
    };
  });
}

function matchesScope(
  row: ActivityReviewRow,
  scope: ActivityScope,
  colleague: ColleagueIdentity | null,
  now = new Date(),
): boolean {
  switch (scope) {
    case "all":
      return true;
    case "all_open":
      return isActiveStatus(row.activity.ActionStatus);
    case "upcoming": {
      if (!isActiveStatus(row.activity.ActionStatus)) return false;
      const todayMs = startOfDay(now).getTime();
      return row.activityDateMs >= todayMs;
    }
    case "completed":
      return row.isCompleted || row.isCancelled;
    case "focus":
      return isActiveStatus(row.activity.ActionStatus) && row.requiresAttention;
    case "my_work": {
      if (!isActiveStatus(row.activity.ActionStatus)) return false;
      if (!colleague) return false;
      const isOwner = personMatchesColleague(row.activity.ActivityOwner, colleague);
      const isShared = (row.activity.SharedWith ?? []).some((person) =>
        personMatchesColleague(person, colleague),
      );
      return isOwner || isShared;
    }
    default:
      return true;
  }
}

function buildSearchHaystack(row: ActivityReviewRow): string {
  const a = row.activity;
  return [
    a.ActivityID,
    row.headline,
    a.Subject,
    a.Summary,
    a.ActivityDescription,
    row.companyLabel !== "—" ? row.companyLabel : "",
    row.dealLabel !== "—" ? row.dealLabel : "",
    row.dealCode,
    row.contactLabel !== "—" ? row.contactLabel : "",
    row.projectLabel !== "—" ? row.projectLabel : "",
    a.ActivityType,
    a.ActionStatus,
    a.Priority,
    a.ActionOutcome,
    a.NextAction,
    row.ownerLabel !== "Unassigned" ? row.ownerLabel : "",
    ...(a.SharedWith ?? []).map((p) => p.Title),
    ...(a.LinkedContacts ?? []).map((c) => c.Title),
    ...(a.LinkedDeals ?? []).map((d) => d.Title),
    ...(a.Stakeholders ?? []).flatMap((s) => [s.name, s.role]),
    ...(a.KeyDecisions ?? []),
    ...(a.AgreedActions ?? []).map((item) => item.text),
    ...(a.Risks ?? []),
    ...(a.LinkedDocuments ?? []).map((d) => d.Title),
    a.EventDetails?.location,
    a.EventDetails?.organizer,
    a.EventDetails?.objective,
    ...(a.EventDetails?.themes ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function matchesSearchToken(row: ActivityReviewRow, token: string, haystack: string): boolean {
  const colonIdx = token.indexOf(":");
  if (colonIdx > 0) {
    const prefix = token.slice(0, colonIdx);
    const val = token.slice(colonIdx + 1).trim();
    if (!val) return true;
    switch (prefix) {
      case "id":
        return row.activityId.toLowerCase().includes(val);
      case "company":
        return row.companyLabel.toLowerCase().includes(val);
      case "deal":
      case "opp":
      case "opportunity":
        return (
          row.dealLabel.toLowerCase().includes(val) ||
          (row.dealCode?.toLowerCase().includes(val) ?? false)
        );
      case "contact":
        return (
          row.contactLabel.toLowerCase().includes(val) ||
          (row.activity.Stakeholders ?? []).some((s) =>
            s.name.toLowerCase().includes(val),
          )
        );
      case "owner":
        return row.ownerLabel.toLowerCase().includes(val);
      case "type":
        return row.activity.ActivityType.toLowerCase().includes(val);
      case "status":
        return row.activity.ActionStatus.toLowerCase().includes(val);
      case "project":
        return row.projectLabel.toLowerCase().includes(val);
      default:
        return haystack.includes(token);
    }
  }
  return haystack.includes(token);
}

function matchesSearch(row: ActivityReviewRow, search: string): boolean {
  const trimmed = search.trim().toLowerCase();
  if (!trimmed) return true;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = buildSearchHaystack(row);
  return tokens.every((token) => matchesSearchToken(row, token, haystack));
}

function matchesOwnerFilters(
  row: ActivityReviewRow,
  owners: string[],
  colleague: ColleagueIdentity | null,
): boolean {
  if (owners.length === 0) return true;
  return owners.some((ownerFilter) => {
    if (ownerFilter === OWNER_SPECIAL.ME) {
      return Boolean(colleague) && personMatchesColleague(row.activity.ActivityOwner, colleague!);
    }
    if (ownerFilter === OWNER_SPECIAL.SHARED_WITH_ME) {
      return (
        Boolean(colleague) &&
        (row.activity.SharedWith ?? []).some((person) =>
          personMatchesColleague(person, colleague!),
        )
      );
    }
    if (ownerFilter === OWNER_SPECIAL.UNASSIGNED) {
      return !row.activity.ActivityOwner?.Title?.trim();
    }
    const lower = ownerFilter.toLowerCase();
    return (
      row.activity.ActivityOwner?.Title?.toLowerCase() === lower ||
      String(row.activity.ActivityOwner?.Id ?? "").toLowerCase() === lower ||
      (row.activity.SharedWith ?? []).some(
        (p) =>
          p.Title?.toLowerCase() === lower ||
          String(p.Id ?? "").toLowerCase() === lower,
      )
    );
  });
}

function matchesDateFilter(
  row: ActivityReviewRow,
  state: Pick<ActivityQueryState, "dateField" | "datePreset" | "dateFrom" | "dateTo">,
  now: Date,
): boolean {
  if (!state.datePreset && !state.dateFrom && !state.dateTo) return true;

  if (state.datePreset === "overdue") {
    return isFollowUpOverdue(row.activity);
  }
  if (state.datePreset === "this_week") {
    return isActivityThisWeek(row.activity);
  }

  const targetDate =
    state.dateField === "due"
      ? parseDateSafe(row.activity.NextActionDate)
      : parseDateSafe(row.activity.ActivityDate);

  if (!targetDate) return false;
  const targetMs = targetDate.getTime();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);

  switch (state.datePreset) {
    case "today":
      return targetMs >= todayStart.getTime() && targetMs <= todayEnd.getTime();
    case "last_7d": {
      const from = new Date(todayStart);
      from.setDate(from.getDate() - 7);
      return targetMs >= from.getTime() && targetMs <= todayEnd.getTime();
    }
    case "last_30d": {
      const from = new Date(todayStart);
      from.setDate(from.getDate() - 30);
      return targetMs >= from.getTime() && targetMs <= todayEnd.getTime();
    }
    case "next_30d": {
      const to = new Date(todayEnd);
      to.setDate(to.getDate() + 30);
      return targetMs >= todayStart.getTime() && targetMs <= to.getTime();
    }
    case "custom":
    case "": {
      const from = parseDateSafe(state.dateFrom);
      const to = parseDateSafe(state.dateTo);
      if (from && targetMs < startOfDay(from).getTime()) return false;
      if (to && targetMs > endOfDay(to).getTime()) return false;
      return true;
    }
    default:
      return true;
  }
}

function matchesFlags(row: ActivityReviewRow, flags: ActivityFlagFilter[]): boolean {
  if (flags.length === 0) return true;
  const a = row.activity;
  return flags.every((flag) => {
    switch (flag) {
      case "has_risks":
        return (a.Risks?.length ?? 0) > 0;
      case "action_required":
        return Boolean(a.ActionRequired);
      case "ai_proposed":
        return Boolean(a.IsAiProposed);
      case "teams_scheduled":
        return Boolean(a.TeamsScheduled || a.TeamsJoinUrl);
      case "outlook_reconciled":
        return Boolean(a.ReconciledFromOutlook || a.OutlookMessageId);
      case "has_docs":
        return (a.LinkedDocuments?.length ?? 0) > 0;
      default:
        return true;
    }
  });
}

export function filterActivityReviewRows(
  rows: ActivityReviewRow[],
  state: ActivityQueryState,
  companies: Company[],
  currentUserName?: string,
  userScope?: ActivityUserScope,
  now = new Date(),
): ActivityReviewRow[] {
  const colleague = toColleagueScope(currentUserName, userScope);
  const contactLookup = state.contactId
    ? companies.flatMap((c) => c.contacts).find((c) => c.ContactID === state.contactId)
    : undefined;

  return rows.filter((row) => {
    if (!matchesScope(row, state.scope, colleague, now)) return false;

    if (state.types.length > 0 && !state.types.includes(row.activity.ActivityType)) {
      return false;
    }

    if (state.statuses.length > 0 && !state.statuses.includes(row.activity.ActionStatus)) {
      return false;
    }

    if (!matchesOwnerFilters(row, state.owners, colleague)) return false;

    if (state.companyId) {
      if (state.companyId === COMPANY_UNLINKED) {
        if (row.companyId || row.activity.Company?.Title || row.dealId || row.activity.ProjectId) {
          return false;
        }
      } else {
        const company = companies.find(
          (c) => c.CompanyID === state.companyId || c.Title === state.companyId,
        );
        const matched =
          row.companyId === state.companyId ||
          (company && row.companyLabel.toLowerCase() === company.Title.toLowerCase()) ||
          row.companyLabel.toLowerCase() === state.companyId.toLowerCase();
        if (!matched) return false;
      }
    }

    if (state.dealId && row.dealId !== state.dealId) return false;

    if (state.contactId) {
      if (!activityMatchesContact(row.activity, state.contactId, contactLookup)) {
        return false;
      }
    }

    if (state.projectId) {
      const pid = row.activity.ProjectId?.trim() || row.activity.ProjectName?.trim();
      if (pid !== state.projectId) return false;
    }

    if (state.priorities.length > 0) {
      const p = row.activity.Priority ?? "Normal";
      if (!state.priorities.includes(p)) return false;
    }

    if (state.outcomes.length > 0) {
      const o = row.activity.ActionOutcome;
      if (!o || !state.outcomes.includes(o)) return false;
    }

    if (!matchesFlags(row, state.flags)) return false;
    if (!matchesDateFilter(row, state, now)) return false;
    if (!matchesSearch(row, state.search)) return false;

    return true;
  });
}

export function defaultSortForScope(scope: ActivityScope): ActivitySort {
  switch (scope) {
    case "focus":
      return { key: "attention", dir: "desc" };
    case "upcoming":
      return { key: "activityDate", dir: "asc" };
    case "my_work":
      return { key: "dueDate", dir: "asc" };
    case "all":
    case "all_open":
    case "completed":
    default:
      return { key: "activityDate", dir: "desc" };
  }
}

export function sortActivityReviewRows(
  rows: ActivityReviewRow[],
  sort: ActivitySort | null,
  scope: ActivityScope,
): ActivityReviewRow[] {
  const effective = sort ?? defaultSortForScope(scope);
  const mult = effective.dir === "asc" ? 1 : -1;

  return [...rows].sort((a, b) => {
    let cmp = 0;
    switch (effective.key) {
      case "attention":
        cmp = a.attentionScore - b.attentionScore;
        if (cmp === 0) cmp = a.activityDateMs - b.activityDateMs;
        break;
      case "activityDate":
        cmp = a.activityDateMs - b.activityDateMs;
        break;
      case "dueDate": {
        const aMissing = a.dueDateMs === null;
        const bMissing = b.dueDateMs === null;
        if (aMissing && bMissing) cmp = a.activityDateMs - b.activityDateMs;
        else if (aMissing) return 1;
        else if (bMissing) return -1;
        else cmp = a.dueDateMs! - b.dueDateMs!;
        break;
      }
      case "subject":
        cmp = a.headline.localeCompare(b.headline, undefined, { sensitivity: "base" });
        break;
      case "company":
        cmp = a.companyLabel.localeCompare(b.companyLabel, undefined, { sensitivity: "base" });
        break;
      case "type":
        cmp = a.activity.ActivityType.localeCompare(b.activity.ActivityType);
        break;
      case "status":
        cmp = a.activity.ActionStatus.localeCompare(b.activity.ActionStatus);
        break;
      case "priority":
        cmp = a.priorityRank - b.priorityRank;
        break;
      case "owner":
        cmp = a.ownerLabel.localeCompare(b.ownerLabel, undefined, { sensitivity: "base" });
        break;
      case "activityId":
        cmp = a.activity.id - b.activity.id;
        break;
    }
    if (cmp !== 0) return cmp * mult;
    return b.activityDateMs - a.activityDateMs;
  });
}

function dateBucketForRow(row: ActivityReviewRow, now: Date): { id: string; label: string; order: number } {
  if (row.isOverdue) return { id: "overdue", label: "Overdue", order: 0 };
  if (row.isDueToday) return { id: "today", label: "Due today", order: 1 };

  const refMs = row.dueDateMs ?? row.activityDateMs;
  if (!refMs) return { id: "undated", label: "Undated", order: 6 };

  const today = startOfDay(now).getTime();
  const diffDays = Math.floor((startOfDay(new Date(refMs)).getTime() - today) / 86_400_000);

  if (diffDays === 0) return { id: "today", label: "Today", order: 1 };
  if (diffDays > 0 && diffDays <= 7) return { id: "upcoming_week", label: "Next 7 days", order: 2 };
  if (diffDays > 7) return { id: "upcoming_later", label: "Upcoming", order: 3 };
  if (diffDays >= -7) return { id: "last_7d", label: "Last 7 days", order: 4 };
  if (diffDays >= -30) return { id: "last_30d", label: "Last 30 days", order: 5 };
  return { id: "earlier", label: "Earlier", order: 6 };
}

export function groupActivityReviewRows(
  rows: ActivityReviewRow[],
  groupBy: ActivityGroupBy,
  now = new Date(),
): ActivityRowGroup[] {
  if (groupBy === "none") {
    return [{ id: "all", label: "", rows }];
  }

  const buckets = new Map<string, { label: string; order: number; rows: ActivityReviewRow[] }>();

  for (const row of rows) {
    let key: string;
    let label: string;
    let order = 0;

    switch (groupBy) {
      case "date": {
        const b = dateBucketForRow(row, now);
        key = b.id;
        label = b.label;
        order = b.order;
        break;
      }
      case "company":
        key = row.companyLabel === "—" ? "__unlinked__" : row.companyLabel;
        label = row.companyLabel === "—" ? "No company linked" : row.companyLabel;
        order = row.companyLabel === "—" ? 1 : 0;
        break;
      case "status":
        key = row.activity.ActionStatus;
        label = row.activity.ActionStatus;
        order = ACTION_STATUSES.indexOf(row.activity.ActionStatus);
        break;
      case "owner":
        key = row.ownerLabel;
        label = row.ownerLabel;
        order = row.ownerLabel === "Unassigned" ? 1 : 0;
        break;
    }

    const existing = buckets.get(key);
    if (existing) existing.rows.push(row);
    else buckets.set(key, { label, order, rows: [row] });
  }

  return Array.from(buckets.entries())
    .sort(([, a], [, b]) => {
      if (a.order !== b.order) return a.order - b.order;
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    })
    .map(([id, entry]) => ({ id, label: entry.label, rows: entry.rows }));
}

export function computeScopeCounts(
  rows: ActivityReviewRow[],
  currentUserName?: string,
  userScope?: ActivityUserScope,
  now = new Date(),
): Record<ActivityScope, number> {
  const colleague = toColleagueScope(currentUserName, userScope);
  return {
    all: rows.length,
    focus: rows.filter((r) => matchesScope(r, "focus", colleague, now)).length,
    upcoming: rows.filter((r) => matchesScope(r, "upcoming", colleague, now)).length,
    my_work: rows.filter((r) => matchesScope(r, "my_work", colleague, now)).length,
    all_open: rows.filter((r) => matchesScope(r, "all_open", colleague, now)).length,
    completed: rows.filter((r) => matchesScope(r, "completed", colleague, now)).length,
  };
}

/** Map legacy view/quick-filter names (from SmartAssist or older links) to ActivityQueryState patches. */
export function normalizeLegacyViewPatch(view: string): Partial<ActivityQueryState> {
  switch (view) {
    case "all":
      return { scope: "all" };
    case "upcoming":
      return { scope: "upcoming" };
    case "focus":
    case "attention":
    case "needs_attention":
      return { scope: "focus" };
    case "my_work":
    case "mine":
      return { scope: "my_work" };
    case "my_tasks":
      return { scope: "my_work", types: ["Task"] };
    case "shared_with_me":
      return { scope: "all_open", owners: [OWNER_SPECIAL.SHARED_WITH_ME] };
    case "tasks":
      return { scope: "all_open", types: ["Task"] };
    case "meetings":
      return { scope: "all_open", types: ["Meeting", "Teams Meeting"] };
    case "calls":
      return { scope: "all_open", types: ["Phone Call"] };
    case "planned":
      return { scope: "all_open", statuses: ["Planned", "Open"] };
    case "overdue":
      return { scope: "all_open", datePreset: "overdue" };
    case "due_today":
      return { scope: "all_open", datePreset: "today", dateField: "due" };
    case "this_week":
      return { scope: "all_open", datePreset: "this_week" };
    case "all_open":
      return { scope: "all_open" };
    case "completed":
      return { scope: "completed" };
    default:
      return {};
  }
}

function splitList(raw: string | null): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

const VALID_SCOPES = new Set<string>(ACTIVITY_SCOPES.map((s) => s.id));
const VALID_TYPES = new Set<string>(ACTIVITY_TYPES);
const VALID_STATUSES = new Set<string>(ACTION_STATUSES);
const VALID_PRIORITIES = new Set<string>(ACTIVITY_PRIORITIES);
const VALID_OUTCOMES = new Set<string>(["Positive", "Neutral", "Negative", "Pending"]);
const VALID_FLAGS = new Set<string>(ACTIVITY_FLAG_OPTIONS.map((f) => f.id));
const VALID_DATE_PRESETS = new Set<string>(ACTIVITY_DATE_PRESETS.map((p) => p.id));
const VALID_GROUP_BY = new Set<string>(ACTIVITY_GROUP_OPTIONS.map((g) => g.id));
const VALID_SORT_KEYS = new Set<string>([
  "attention",
  "activityDate",
  "dueDate",
  "subject",
  "company",
  "type",
  "status",
  "priority",
  "owner",
  "activityId",
]);

export function parseActivityQueryFromSearchParams(
  params: URLSearchParams,
): ActivityQueryState {
  let state: ActivityQueryState = { ...DEFAULT_ACTIVITY_QUERY };

  const legacyView = params.get("view");
  if (legacyView) {
    state = { ...state, ...normalizeLegacyViewPatch(legacyView) };
  }

  const scopeParam = params.get("scope");
  if (scopeParam && VALID_SCOPES.has(scopeParam)) {
    state.scope = scopeParam as ActivityScope;
  }

  const q = params.get("q");
  if (q) state.search = q;

  const types = splitList(params.get("type")).filter((t): t is ActivityType =>
    VALID_TYPES.has(t),
  );
  if (types.length > 0) state.types = types;

  const statuses = splitList(params.get("status")).filter((s): s is ActionStatus =>
    VALID_STATUSES.has(s),
  );
  if (statuses.length > 0) state.statuses = statuses;

  const owners = splitList(params.get("owner"));
  if (owners.length > 0) state.owners = owners;

  const company = params.get("company");
  if (company) state.companyId = company;

  const deal = params.get("deal");
  if (deal) state.dealId = deal;

  const contact = params.get("contact");
  if (contact) state.contactId = contact;

  const project = params.get("project");
  if (project) state.projectId = project;

  const dateField = params.get("dateField");
  if (dateField === "due" || dateField === "activity") {
    state.dateField = dateField;
  }

  const datePreset = params.get("date");
  if (datePreset && VALID_DATE_PRESETS.has(datePreset)) {
    state.datePreset = datePreset as ActivityDatePreset;
  }

  const dateFrom = params.get("from");
  if (dateFrom) {
    state.dateFrom = dateFrom;
    if (!state.datePreset) state.datePreset = "custom";
  }

  const dateTo = params.get("to");
  if (dateTo) {
    state.dateTo = dateTo;
    if (!state.datePreset) state.datePreset = "custom";
  }

  const priorities = splitList(params.get("priority")).filter(
    (p): p is ActivityPriority => VALID_PRIORITIES.has(p),
  );
  if (priorities.length > 0) state.priorities = priorities;

  const outcomes = splitList(params.get("outcome")).filter(
    (o): o is Exclude<ActionOutcome, ""> => VALID_OUTCOMES.has(o),
  );
  if (outcomes.length > 0) state.outcomes = outcomes;

  const flags = splitList(params.get("flag")).filter(
    (f): f is ActivityFlagFilter => VALID_FLAGS.has(f),
  );
  if (flags.length > 0) state.flags = flags;

  const sortParam = params.get("sort");
  if (sortParam) {
    const [key, dir] = sortParam.split(":");
    if (key && VALID_SORT_KEYS.has(key) && (dir === "asc" || dir === "desc")) {
      state.sort = { key: key as ActivitySortKey, dir };
    }
  }

  const groupParam = params.get("group");
  if (groupParam && VALID_GROUP_BY.has(groupParam)) {
    state.groupBy = groupParam as ActivityGroupBy;
  }

  return state;
}

const QUERY_PARAM_KEYS = [
  "scope",
  "view",
  "q",
  "type",
  "status",
  "owner",
  "company",
  "deal",
  "contact",
  "project",
  "dateField",
  "date",
  "from",
  "to",
  "priority",
  "outcome",
  "flag",
  "sort",
  "group",
] as const;

export function serializeActivityQueryToSearchParams(
  state: ActivityQueryState,
  baseParams?: URLSearchParams,
): URLSearchParams {
  const params = new URLSearchParams(baseParams ? baseParams.toString() : "");
  for (const key of QUERY_PARAM_KEYS) {
    params.delete(key);
  }

  if (state.scope !== DEFAULT_ACTIVITY_QUERY.scope) params.set("scope", state.scope);
  if (state.search.trim()) params.set("q", state.search.trim());
  if (state.types.length > 0) params.set("type", state.types.join(","));
  if (state.statuses.length > 0) params.set("status", state.statuses.join(","));
  if (state.owners.length > 0) params.set("owner", state.owners.join(","));
  if (state.companyId) params.set("company", state.companyId);
  if (state.dealId) params.set("deal", state.dealId);
  if (state.contactId) params.set("contact", state.contactId);
  if (state.projectId) params.set("project", state.projectId);
  if (state.dateField !== "activity" && (state.datePreset || state.dateFrom || state.dateTo)) {
    params.set("dateField", state.dateField);
  }
  if (state.datePreset) params.set("date", state.datePreset);
  if (state.dateFrom) params.set("from", state.dateFrom);
  if (state.dateTo) params.set("to", state.dateTo);
  if (state.priorities.length > 0) params.set("priority", state.priorities.join(","));
  if (state.outcomes.length > 0) params.set("outcome", state.outcomes.join(","));
  if (state.flags.length > 0) params.set("flag", state.flags.join(","));
  if (state.sort) params.set("sort", `${state.sort.key}:${state.sort.dir}`);
  if (state.groupBy !== "none") params.set("group", state.groupBy);

  return params;
}

export function buildActivityFilterChips(
  state: ActivityQueryState,
  onChange: (patch: Partial<ActivityQueryState>) => void,
  lookups: {
    companies: Company[];
    pipelines: PipelineRow[];
    contacts: Array<{ id: string; label: string }>;
    projects: Array<{ id: string; label: string }>;
  },
): FilterSummaryChip[] {
  const chips: FilterSummaryChip[] = [];

  if (state.scope !== "all") {
    const label =
      ACTIVITY_SCOPES.find((s) => s.id === state.scope)?.label ?? state.scope;
    chips.push({
      id: "scope",
      label: "View",
      value: label,
      onRemove: () => onChange({ scope: "all" }),
    });
  }

  if (state.types.length > 0) {
    chips.push({
      id: "type",
      label: "Type",
      value: state.types.join(", "),
      onRemove: () => onChange({ types: [] }),
    });
  }

  if (state.statuses.length > 0) {
    chips.push({
      id: "status",
      label: "Status",
      value: state.statuses.join(", "),
      onRemove: () => onChange({ statuses: [] }),
    });
  }

  if (state.owners.length > 0) {
    const ownerLabels = state.owners.map((o) => {
      if (o === OWNER_SPECIAL.ME) return "Assigned to me";
      if (o === OWNER_SPECIAL.SHARED_WITH_ME) return "Shared with me";
      if (o === OWNER_SPECIAL.UNASSIGNED) return "Unassigned";
      return o;
    });
    chips.push({
      id: "owner",
      label: "Owner",
      value: ownerLabels.join(", "),
      onRemove: () => onChange({ owners: [] }),
    });
  }

  if (state.companyId) {
    const label =
      state.companyId === COMPANY_UNLINKED
        ? "Unlinked only"
        : lookups.companies.find((c) => c.CompanyID === state.companyId)?.Title ??
          state.companyId;
    chips.push({
      id: "company",
      label: "Company",
      value: label,
      onRemove: () => onChange({ companyId: "" }),
    });
  }

  if (state.dealId) {
    const pipeline = lookups.pipelines.find((p) => p.id === state.dealId);
    chips.push({
      id: "deal",
      label: "Opportunity",
      value: pipeline ? `${pipeline.assetName} (${pipeline.id})` : state.dealId,
      onRemove: () => onChange({ dealId: "" }),
    });
  }

  if (state.contactId) {
    const contact = lookups.contacts.find((c) => c.id === state.contactId);
    chips.push({
      id: "contact",
      label: "Contact",
      value: contact?.label ?? state.contactId,
      onRemove: () => onChange({ contactId: "" }),
    });
  }

  if (state.projectId) {
    const project = lookups.projects.find((p) => p.id === state.projectId);
    chips.push({
      id: "project",
      label: "Project",
      value: project?.label ?? state.projectId,
      onRemove: () => onChange({ projectId: "" }),
    });
  }

  if (state.datePreset || state.dateFrom || state.dateTo) {
    const fieldLabel = state.dateField === "due" ? "Due date" : "Date";
    let value: string;
    if (state.datePreset === "custom" || (!state.datePreset && (state.dateFrom || state.dateTo))) {
      value = `${state.dateFrom || "…"} → ${state.dateTo || "…"}`;
    } else {
      value =
        ACTIVITY_DATE_PRESETS.find((p) => p.id === state.datePreset)?.label ??
        state.datePreset;
    }
    chips.push({
      id: "date",
      label: fieldLabel,
      value,
      onRemove: () =>
        onChange({ datePreset: "", dateFrom: "", dateTo: "", dateField: "activity" }),
    });
  }

  if (state.priorities.length > 0) {
    chips.push({
      id: "priority",
      label: "Priority",
      value: state.priorities.join(", "),
      onRemove: () => onChange({ priorities: [] }),
    });
  }

  if (state.outcomes.length > 0) {
    chips.push({
      id: "outcome",
      label: "Outcome",
      value: state.outcomes.join(", "),
      onRemove: () => onChange({ outcomes: [] }),
    });
  }

  if (state.flags.length > 0) {
    const labels = state.flags.map(
      (f) => ACTIVITY_FLAG_OPTIONS.find((opt) => opt.id === f)?.label ?? f,
    );
    chips.push({
      id: "flag",
      label: "Signals",
      value: labels.join(", "),
      onRemove: () => onChange({ flags: [] }),
    });
  }

  if (state.search.trim()) {
    chips.push({
      id: "search",
      label: "Search",
      value: state.search.trim(),
      onRemove: () => onChange({ search: "" }),
    });
  }

  return chips;
}
