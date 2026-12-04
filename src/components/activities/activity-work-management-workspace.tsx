"use client";

import { formatShortDate, formatTime } from "@/lib/regional-format-preference";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Download, Plus, RefreshCw, Video } from "lucide-react";
import type { UntrackedOutlookCalendarEvent } from "@/app/api/m365/calendar/upcoming/route";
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
              <h1 className="text-lg font-semibold leading-snug tracking-tight text-carbon-blue">
                {mission.attention.headline}
              </h1>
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

      <OutlookCalendarInboxStrip onLinked={refreshActivities} />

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
        <h1 className="text-lg font-semibold leading-snug tracking-tight text-carbon-blue">
          Nothing planned yet
        </h1>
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

/**
 * Opt-in Outlook & Teams calendar inbox strip (only visible to the signed-in user).
 * Lets colleagues link non-private Outlook/Teams meetings directly into SmartCRM
 * without automatically ingesting personal appointments.
 */
function OutlookCalendarInboxStrip({
  onLinked,
}: {
  onLinked: (activity?: Activity) => void;
}) {
  const [events, setEvents] = useState<UntrackedOutlookCalendarEvent[]>([]);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetch("/api/m365/calendar/upcoming?days=30", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setConnected(false);
          setEvents([]);
          setErrorCode("FETCH_FAILED");
          return;
        }
        const data = (await res.json()) as {
          connected?: boolean;
          events?: UntrackedOutlookCalendarEvent[];
          errorCode?: string;
        };
        if (!active) return;
        setConnected(Boolean(data.connected));
        setErrorCode(data.errorCode ?? null);
        setEvents(Array.isArray(data.events) ? data.events : []);
      })
      .catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) return;
        setConnected(false);
        setEvents([]);
        setErrorCode("FETCH_FAILED");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadTick]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setLinkError(null);
    setReloadTick((v) => v + 1);
  }, []);

  const linkEvent = async (ev: UntrackedOutlookCalendarEvent) => {
    setLinkingId(ev.id);
    setLinkError(null);
    try {
      const res = await fetch("/api/calendar/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: ev.id,
          companyIds: ev.suggestedCompanyId ? [ev.suggestedCompanyId] : undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        activity?: Activity;
        message?: string;
      } | null;
      if (!res.ok || data?.ok === false) {
        setLinkError(data?.message || "Could not link this Outlook meeting to SmartCRM.");
        return;
      }
      setEvents((curr) => curr.filter((item) => item.id !== ev.id));
      onLinked(data?.activity);
    } catch {
      setLinkError("Network error while linking this Outlook meeting.");
    } finally {
      setLinkingId(null);
    }
  };

  if (loading && connected === null) return null;

  if (connected === false) {
    const canReconnect = errorCode !== "ENCRYPTION_SECRET_MISSING";
    return (
      <section
        aria-label="Outlook calendar connection"
        className="flex flex-wrap items-center justify-between gap-3 border border-upcycle-orange/30 bg-upcycle-orange/[0.05] px-4 py-3 text-[13px] text-carbon-blue"
      >
        <p>
          {errorCode === "ENCRYPTION_SECRET_MISSING"
            ? "Outlook and Teams meetings are not synced — TOKEN_ENCRYPTION_SECRET is missing on this server."
            : "Outlook and Teams meetings are not synced. Reconnect Microsoft 365 to see and link your meetings."}
        </p>
        {canReconnect ? (
          <button
            type="button"
            onClick={() =>
              window.location.assign("/api/auth/m365/login?prompt=consent&returnTo=%2Factivities")
            }
            className="inline-flex shrink-0 items-center border border-upcycle-orange bg-upcycle-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-upcycle-orange/90"
          >
            Reconnect Microsoft 365
          </button>
        ) : null}
      </section>
    );
  }

  if (events.length === 0) return null;

  const visible = showAll ? events : events.slice(0, 5);

  return (
    <section
      aria-label="Unlinked Outlook and Teams meetings"
      className={`${WORKSPACE_PANEL_SURFACE} px-5 py-4 sm:px-6`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-carbon-blue/10 pb-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-upcycle-orange">
            Only visible to you · Outlook &amp; Teams
          </p>
          <p className="mt-0.5 text-[13px] text-carbon-blue/70">
            {events.length} unlinked meeting{events.length === 1 ? "" : "s"} in your Outlook
            calendar (private meetings stay excluded). Link a meeting to share it in SmartCRM.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-xs font-medium text-carbon-blue hover:border-upcycle-orange disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          Sync Outlook
        </button>
      </div>

      {linkError ? (
        <p className="mt-3 border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
          {linkError}
        </p>
      ) : null}

      <ul className="divide-y divide-carbon-blue/10">
        {visible.map((ev) => {
          const start = new Date(ev.startDate);
          const whenLabel = `${formatShortDate(start)} · ${formatTime(start)}`;
          const isBusy = linkingId === ev.id;
          return (
            <li
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-[13px]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-carbon-blue">{ev.subject}</span>
                  {ev.isTeams ? (
                    <span className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-carbon-blue/[0.03] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/70">
                      <Video className="size-3" />
                      Teams
                    </span>
                  ) : null}
                  {ev.suggestedCompanyName ? (
                    <span className="text-xs text-carbon-blue/65">
                      · {ev.suggestedCompanyName}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs text-carbon-blue/55">
                  {whenLabel}
                  {ev.attendees.length > 0
                    ? ` · ${ev.attendees.length} attendee${ev.attendees.length === 1 ? "" : "s"}`
                    : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {ev.joinUrl ? (
                  <a
                    href={ev.joinUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-xs font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
                  >
                    <Video className="size-3.5" />
                    Join
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void linkEvent(ev)}
                  className="inline-flex items-center gap-1.5 border border-upcycle-orange bg-upcycle-orange px-3 py-1.5 text-xs font-semibold text-white hover:bg-upcycle-orange/90 disabled:opacity-50"
                >
                  <Download className="size-3.5" />
                  {isBusy ? "Linking…" : "Link to SmartCRM"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {events.length > 5 ? (
        <div className="mt-2 border-t border-carbon-blue/10 pt-2">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="text-xs font-semibold text-carbon-blue/65 hover:text-upcycle-orange"
          >
            {showAll ? "Show fewer" : `Show all ${events.length} Outlook meetings`}
          </button>
        </div>
      ) : null}
    </section>
  );
}
