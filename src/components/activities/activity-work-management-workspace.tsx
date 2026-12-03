"use client";

import { formatShortDate } from "@/lib/regional-format-preference";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Plus } from "lucide-react";
import { ActivityAgendaView } from "@/components/activities/activity-agenda-view";
import { ActivityBoardView } from "@/components/activities/activity-board-view";
import { ActivityCreateWizard } from "@/components/activities/activity-create-wizard";
import { ActivityIntelligentTable } from "@/components/activities/activity-intelligent-table";
import { ActivityQuickPeekDrawer } from "@/components/activities/activity-quick-peek-drawer";
import { ActivityReviewToolbar } from "@/components/activities/activity-review-toolbar";
import { ActivityTimeline } from "@/components/activities/activity-timeline";
import { WORKSPACE_PANEL_SURFACE } from "@/lib/workspace-design-system";
import { useAuth } from "@/context/auth-context";
import { useWorkspaceFilterBridge } from "@/hooks/use-workspace-filter-bridge";
import { buildActivityMissionControl } from "@/lib/activity-mission-control";
import {
  buildActivityFilterChips,
  buildActivityReviewRows,
  computeScopeCounts,
  DEFAULT_ACTIVITY_QUERY,
  defaultSortForScope,
  filterActivityReviewRows,
  groupActivityReviewRows,
  normalizeLegacyViewPatch,
  parseActivityQueryFromSearchParams,
  serializeActivityQueryToSearchParams,
  sortActivityReviewRows,
  type ActivityQueryState,
} from "@/lib/activity-query";
import {
  defaultActivityListColumnVisibility,
  readActivityListColumnVisibility,
  writeActivityListColumnVisibility,
  type ActivityListColumnVisibility,
  type ActivityListOptionalColumnId,
} from "@/lib/activity-list-columns";
import {
  BUILT_IN_ACTIVITY_VIEWS,
  materializeSavedView,
  readCustomActivityViews,
  writeCustomActivityViews,
  type ActivitySavedView,
} from "@/lib/activity-saved-views";
import { mergeStandardBioUserOptions } from "@/lib/standard-bio-users";
import { syncActivityUpdate } from "@/lib/sync-activity";
import { EDITORIAL_GAP_BLOCK } from "@/lib/editorial-design-system";
import type { Company, SharePointPerson } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { ActionStatus, Activity, ActivityType } from "@/types/activity";
import type { StandardBioUserRecord } from "@/types/user-access";
import type { SyncedMailSummary } from "@/lib/email-intelligence-data";
import { normalizeMultiFilter, normalizeSingleFilter } from "@/types/workspace-filters";

const NEW_BUTTON_CLASS =
  "inline-flex items-center gap-1.5 border border-upcycle-orange/30 bg-upcycle-orange px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-upcycle-orange/90";

const BRIDGE_FILTER_KEYS = [
  "view",
  "scope",
  "type",
  "status",
  "company",
  "deal",
  "contact",
  "project",
  "date",
] as const;

export function ActivityWorkManagementWorkspace({
  activities: initialActivities,
  companies,
  pipelines,
  assignableUsers = [],
  onActivitiesChange,
  syncedMail,
  displayMode = "work",
}: {
  activities: Activity[];
  companies: Company[];
  pipelines: PipelineRow[];
  assignableUsers?: StandardBioUserRecord[];
  onActivitiesChange?: () => void;
  syncedMail?: SyncedMailSummary;
  displayMode?: "work" | "agenda" | "board" | "timeline";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [activities, setActivities] = useState(initialActivities);
  const [syncedFrom, setSyncedFrom] = useState(initialActivities);
  const [queryState, setQueryState] = useState<ActivityQueryState>(() =>
    parseActivityQueryFromSearchParams(new URLSearchParams(searchParams.toString())),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedActivityId, setSelectedActivityId] = useState<string | null>(null);
  const [columnVisibility, setColumnVisibility] = useState<ActivityListColumnVisibility>(
    defaultActivityListColumnVisibility,
  );
  const [customViews, setCustomViews] = useState<ActivitySavedView[]>([]);

  // Server data wins whenever the page refreshes (derived during render, no effect).
  if (syncedFrom !== initialActivities) {
    setSyncedFrom(initialActivities);
    setActivities(initialActivities);
  }

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- hydrate browser preferences after mount */
    setColumnVisibility(readActivityListColumnVisibility());
    setCustomViews(readCustomActivityViews());
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // Push query state to URL so Back navigation, deep-links, and Work ↔ Timeline ↔ Calendar stay in sync.
  const syncStateToUrl = useCallback(
    (next: ActivityQueryState) => {
      const current = new URLSearchParams(
        typeof window !== "undefined" ? window.location.search : searchParams.toString(),
      );
      const updated = serializeActivityQueryToSearchParams(next, current);
      const nextQs = updated.toString();
      const prevQs = current.toString();
      if (nextQs === prevQs) return;
      router.replace(nextQs ? `${pathname}?${nextQs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const updateQuery = useCallback(
    (patch: Partial<ActivityQueryState>) => {
      setQueryState((current) => {
        const next: ActivityQueryState = { ...current, ...patch };
        syncStateToUrl(next);
        return next;
      });
    },
    [syncStateToUrl],
  );

  const replaceQuery = useCallback(
    (next: ActivityQueryState) => {
      setQueryState(next);
      syncStateToUrl(next);
    },
    [syncStateToUrl],
  );

  // Honor SmartAssist filter bridge intents (e.g. "show overdue activities").
  const applyBridge = useCallback(
    (patch: {
      filters?: Record<string, string | string[]>;
      search?: string;
      owner?: string;
    }) => {
      setQueryState((current) => {
        let next = { ...current };
        if (patch.filters) {
          const view = normalizeSingleFilter(patch.filters.view, "");
          if (view) next = { ...next, ...normalizeLegacyViewPatch(view) };
          const scope = normalizeSingleFilter(patch.filters.scope, "");
          if (scope) next = { ...next, ...normalizeLegacyViewPatch(scope) };
          const types = normalizeMultiFilter(patch.filters.type) as ActivityType[];
          if (types.length > 0) next.types = types;
          const statuses = normalizeMultiFilter(patch.filters.status) as ActionStatus[];
          if (statuses.length > 0) next.statuses = statuses;
          const companyId = normalizeSingleFilter(patch.filters.company, "");
          if (companyId) next.companyId = companyId;
          const dealId = normalizeSingleFilter(patch.filters.deal, "");
          if (dealId) next.dealId = dealId;
          const contactId = normalizeSingleFilter(patch.filters.contact, "");
          if (contactId) next.contactId = contactId;
          const projectId = normalizeSingleFilter(patch.filters.project, "");
          if (projectId) next.projectId = projectId;
        }
        if (patch.search !== undefined) next.search = patch.search;
        if (patch.owner && patch.owner !== "all") next.owners = [patch.owner];
        syncStateToUrl(next);
        return next;
      });
    },
    [syncStateToUrl],
  );

  useWorkspaceFilterBridge("activities", [...BRIDGE_FILTER_KEYS], applyBridge);

  const allRows = useMemo(
    () => buildActivityReviewRows(activities, companies, pipelines),
    [activities, companies, pipelines],
  );

  const mission = useMemo(
    () => buildActivityMissionControl(activities, pipelines),
    [activities, pipelines],
  );

  const userScope = useMemo(
    () => ({
      id: user.id,
      email: user.email,
      title: user.displayName,
    }),
    [user.id, user.email, user.displayName],
  );

  const scopeCounts = useMemo(
    () => computeScopeCounts(allRows, user.displayName, userScope),
    [allRows, user.displayName, userScope],
  );

  const filteredRows = useMemo(() => {
    const matched = filterActivityReviewRows(
      allRows,
      queryState,
      companies,
      user.displayName,
      userScope,
    );
    return sortActivityReviewRows(matched, queryState.sort, queryState.scope);
  }, [allRows, queryState, companies, user.displayName, userScope]);

  const groupedRows = useMemo(
    () => groupActivityReviewRows(filteredRows, queryState.groupBy),
    [filteredRows, queryState.groupBy],
  );

  const effectiveSort = queryState.sort ?? defaultSortForScope(queryState.scope);

  const primaryFocusActivityId =
    filteredRows.find((row) => row.requiresAttention && !row.isCompleted && !row.isCancelled)
      ?.id ?? null;

  const ownerNames = useMemo(() => {
    const names = new Set<string>();
    for (const row of allRows) {
      if (row.activity.ActivityOwner?.Title?.trim()) {
        names.add(row.activity.ActivityOwner.Title.trim());
      }
      for (const shared of row.activity.SharedWith ?? []) {
        if (shared.Title?.trim()) names.add(shared.Title.trim());
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  const contactOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const company of companies) {
      for (const contact of company.contacts) {
        const label =
          contact.Title || `${contact.FirstName} ${contact.LastName}`.trim();
        if (contact.ContactID && label) {
          seen.set(contact.ContactID, `${label} — ${company.Title}`);
        }
      }
    }
    return Array.from(seen.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [companies]);

  const projectOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of allRows) {
      const id = row.activity.ProjectId?.trim();
      const name = row.activity.ProjectName?.trim();
      if (id) seen.set(id, name || id);
    }
    return Array.from(seen.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [allRows]);

  const activeFilterChips = useMemo(
    () =>
      buildActivityFilterChips(queryState, updateQuery, {
        companies,
        pipelines,
        contacts: contactOptions,
        projects: projectOptions,
      }),
    [queryState, updateQuery, companies, pipelines, contactOptions, projectOptions],
  );

  const handleResetAll = useCallback(() => {
    replaceQuery({ ...DEFAULT_ACTIVITY_QUERY });
  }, [replaceQuery]);

  const handleColumnVisibilityChange = useCallback(
    (id: ActivityListOptionalColumnId, visible: boolean) => {
      setColumnVisibility((current) => {
        const next = { ...current, [id]: visible };
        writeActivityListColumnVisibility(next);
        return next;
      });
    },
    [],
  );

  const savedViews = useMemo(
    () => [...customViews, ...BUILT_IN_ACTIVITY_VIEWS],
    [customViews],
  );

  const handleApplySavedView = useCallback(
    (view: ActivitySavedView) => {
      replaceQuery(materializeSavedView(view));
    },
    [replaceQuery],
  );

  const handleSaveCurrentView = useCallback(
    (name: string) => {
      const view: ActivitySavedView = {
        id: `custom-${Date.now()}`,
        name,
        query: { ...queryState },
      };
      setCustomViews((current) => {
        const next = [view, ...current];
        writeCustomActivityViews(next);
        return next;
      });
    },
    [queryState],
  );

  const handleDeleteSavedView = useCallback((id: string) => {
    setCustomViews((current) => {
      const next = current.filter((v) => v.id !== id);
      writeCustomActivityViews(next);
      return next;
    });
  }, []);

  // Quick-peek selection & keyboard shortcuts (/ to search, j/k to navigate)
  const selectedIndex = useMemo(
    () =>
      selectedActivityId
        ? filteredRows.findIndex((r) => r.activity.ActivityID === selectedActivityId)
        : -1,
    [filteredRows, selectedActivityId],
  );
  const selectedRow = selectedIndex >= 0 ? filteredRows[selectedIndex]! : null;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (event.key === "/" && !isEditable && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (isEditable || filteredRows.length === 0) return;

      if (event.key === "j" || (selectedRow && event.key === "ArrowDown")) {
        event.preventDefault();
        const nextIdx = selectedIndex < 0 ? 0 : Math.min(filteredRows.length - 1, selectedIndex + 1);
        setSelectedActivityId(filteredRows[nextIdx]!.activity.ActivityID);
      } else if (event.key === "k" || (selectedRow && event.key === "ArrowUp")) {
        event.preventDefault();
        const prevIdx = selectedIndex <= 0 ? 0 : selectedIndex - 1;
        setSelectedActivityId(filteredRows[prevIdx]!.activity.ActivityID);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredRows, selectedIndex, selectedRow]);

  const refreshActivities = useCallback(() => {
    void fetch("/api/activities")
      .then((response) => response.json())
      .then((data: Activity[]) => setActivities(data));
    onActivitiesChange?.();
  }, [onActivitiesChange]);

  const assigneeOptions = useMemo(
    () =>
      mergeStandardBioUserOptions(assignableUsers, [
        { Id: user.id, Title: user.displayName, Email: user.email },
      ]),
    [assignableUsers, user.id, user.displayName, user.email],
  );

  const currentUserPerson = useMemo(
    () => ({ Id: user.id, Title: user.displayName, Email: user.email }),
    [user.id, user.displayName, user.email],
  );

  const handleAssigneeChange = useCallback(
    async (activity: Activity, assignee: SharePointPerson) => {
      const sharedWith = (activity.SharedWith ?? []).filter(
        (person) => person.Id !== assignee.Id,
      );
      setActivities((current) =>
        current.map((item) =>
          item.ActivityID === activity.ActivityID
            ? { ...item, ActivityOwner: assignee, SharedWith: sharedWith }
            : item,
        ),
      );
      await syncActivityUpdate(activity.ActivityID, {
        ActivityOwner: assignee,
        SharedWith: sharedWith,
      });
      refreshActivities();
    },
    [refreshActivities],
  );

  const handleSharedWithChange = useCallback(
    async (activity: Activity, sharedWith: SharePointPerson[]) => {
      setActivities((current) =>
        current.map((item) =>
          item.ActivityID === activity.ActivityID ? { ...item, SharedWith: sharedWith } : item,
        ),
      );
      await syncActivityUpdate(activity.ActivityID, { SharedWith: sharedWith });
      refreshActivities();
    },
    [refreshActivities],
  );

  const handleStatusChange = useCallback(
    async (activity: Activity, nextStatus: ActionStatus) => {
      const previous = activity.ActionStatus;
      const apply = (status: ActionStatus) =>
        setActivities((current) =>
          current.map((item) =>
            item.ActivityID === activity.ActivityID ? { ...item, ActionStatus: status } : item,
          ),
        );
      apply(nextStatus);
      try {
        await syncActivityUpdate(activity.ActivityID, { ActionStatus: nextStatus });
        refreshActivities();
        router.refresh();
      } catch {
        apply(previous);
      }
    },
    [refreshActivities, router],
  );

  const handleToggleComplete = useCallback(
    async (activity: Activity, completed: boolean) => {
      await handleStatusChange(activity, completed ? "Completed" : "Open");
    },
    [handleStatusChange],
  );

  const isEmpty = allRows.length === 0;

  return (
    <div className={`flex flex-col ${EDITORIAL_GAP_BLOCK}`}>
      {isEmpty ? (
        <EmptyActivities onNew={() => setCreateOpen(true)} syncedMail={syncedMail} />
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold leading-snug tracking-tight text-carbon-blue">
                {mission.attention.headline}
              </h2>
              <p className="mt-1 text-[13px] text-carbon-blue/55">
                {allRows.length.toLocaleString("en-GB")} total activities recorded · press{" "}
                <kbd className="border border-carbon-blue/15 bg-carbon-blue/[0.03] px-1 py-0.5 font-mono text-[11px] text-carbon-blue/70">
                  /
                </kbd>{" "}
                to search or click any row to quick-peek without losing your filters.
              </p>
            </div>
            <button type="button" onClick={() => setCreateOpen(true)} className={NEW_BUTTON_CLASS}>
              <Plus className="size-3.5" strokeWidth={2} />
              New activity
            </button>
          </div>

          <div className={`${WORKSPACE_PANEL_SURFACE} overflow-hidden p-0`}>
            <ActivityReviewToolbar
              state={queryState}
              onPatch={updateQuery}
              onResetAll={handleResetAll}
              scopeCounts={scopeCounts}
              allRows={allRows}
              filteredCount={filteredRows.length}
              activeFilterChips={activeFilterChips}
              companies={companies}
              pipelines={pipelines}
              contacts={contactOptions}
              projects={projectOptions}
              ownerNames={ownerNames}
              columnVisibility={columnVisibility}
              onColumnVisibilityChange={handleColumnVisibilityChange}
              savedViews={savedViews}
              onApplySavedView={handleApplySavedView}
              onSaveCurrentView={handleSaveCurrentView}
              onDeleteSavedView={handleDeleteSavedView}
              searchInputRef={searchInputRef}
              showColumnsControl={displayMode === "work"}
            />

            {displayMode === "timeline" ? (
              <div className="p-4 sm:p-6">
                <ActivityTimeline
                  activities={filteredRows.map((row) => row.activity)}
                  onSelect={(activity) => setSelectedActivityId(activity.ActivityID)}
                  emptyMessage="No activities match the current filters."
                />
              </div>
            ) : displayMode === "agenda" ? (
              <ActivityAgendaView
                rows={filteredRows}
                selectedActivityId={selectedActivityId}
                onSelect={(activityId) => setSelectedActivityId(activityId)}
                onToggleComplete={handleToggleComplete}
              />
            ) : displayMode === "board" ? (
              <ActivityBoardView
                rows={filteredRows}
                selectedActivityId={selectedActivityId}
                onSelect={(activityId) => setSelectedActivityId(activityId)}
                onStatusChange={handleStatusChange}
              />
            ) : (
              <ActivityIntelligentTable
                rows={filteredRows}
                groups={groupedRows}
                primaryFocusActivityId={primaryFocusActivityId}
                selectedActivityId={selectedActivityId}
                onSelect={(activityId) => setSelectedActivityId(activityId)}
                embedded
                assigneeOptions={assigneeOptions}
                onAssigneeChange={handleAssigneeChange}
                onSharedWithChange={handleSharedWithChange}
                currentUser={currentUserPerson}
                onToggleComplete={handleToggleComplete}
                sort={effectiveSort}
                onSortChange={(nextSort) => updateQuery({ sort: nextSort })}
                columnVisibility={columnVisibility}
              />
            )}
          </div>
        </>
      )}

      <ActivityQuickPeekDrawer
        row={selectedRow}
        index={selectedIndex}
        total={filteredRows.length}
        onClose={() => setSelectedActivityId(null)}
        onPrevious={() => {
          if (selectedIndex > 0) {
            setSelectedActivityId(filteredRows[selectedIndex - 1]!.activity.ActivityID);
          }
        }}
        onNext={() => {
          if (selectedIndex >= 0 && selectedIndex < filteredRows.length - 1) {
            setSelectedActivityId(filteredRows[selectedIndex + 1]!.activity.ActivityID);
          }
        }}
        onToggleComplete={handleToggleComplete}
        onStatusChange={handleStatusChange}
        assigneeOptions={assigneeOptions}
        onAssigneeChange={handleAssigneeChange}
        onSharedWithChange={handleSharedWithChange}
        currentUser={currentUserPerson}
      />

      <ActivityCreateWizard
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={refreshActivities}
        companies={companies}
        pipelines={pipelines}
        defaultOwner={user}
        assignableUsers={assignableUsers}
      />
    </div>
  );
}

/**
 * Nothing planned yet: one thing to do, nothing to filter. If Outlook mail
 * has been synced, say so — the relationship record is not empty, only the
 * plan is.
 */
function EmptyActivities({
  onNew,
  syncedMail,
}: {
  onNew: () => void;
  syncedMail?: SyncedMailSummary;
}) {
  const mailCount = syncedMail?.messageCount ?? 0;
  const latestMail = syncedMail?.latestSentAt
    ? formatShortDate(new Date(syncedMail.latestSentAt))
    : null;

  return (
    <section
      className={`${WORKSPACE_PANEL_SURFACE} flex flex-col items-start gap-4 px-6 py-10 sm:px-8`}
    >
      <div className="max-w-xl">
        <h2 className="text-lg font-semibold leading-snug tracking-tight text-carbon-blue">
          Nothing planned yet
        </h2>
        {mailCount > 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-carbon-blue/70">
            SmartCRM is already following your Outlook mail — {mailCount.toLocaleString("en-GB")}{" "}
            message{mailCount === 1 ? "" : "s"}
            {latestMail ? `, the latest from ${latestMail}` : ""}. You can see them on each company
            and person. What is missing here is the plan: meetings, calls, and tasks you intend to
            do.
          </p>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-carbon-blue/70">
            Plan a meeting, a call, or a task — or paste a link to an event and SmartAssist will
            read the name, dates and place for you. Everything you add shows up here and on the
            calendar.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onNew} className={NEW_BUTTON_CLASS}>
          <Plus className="size-3.5" strokeWidth={2} />
          Plan your first activity
        </button>
        <Link
          href="/activities?mode=calendar"
          className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-carbon-blue/55 hover:text-carbon-blue"
        >
          <CalendarDays className="size-3.5" strokeWidth={2} />
          Open the calendar
        </Link>
      </div>
    </section>
  );
}
