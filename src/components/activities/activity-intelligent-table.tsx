"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronDown, ChevronRight, FileText, Video } from "lucide-react";
import { ActivityTypeIcon } from "@/components/activities/activity-type-icon";
import { TaskAssigneeSelect } from "@/components/activities/task-assignee-select";
import { TaskShareControl } from "@/components/activities/task-share-control";
import { formatActivityDateTime } from "@/lib/activity-utils";
import type { ActivityListColumnVisibility } from "@/lib/activity-list-columns";
import type {
  ActivityReviewRow,
  ActivityRowGroup,
  ActivitySort,
  ActivitySortKey,
} from "@/lib/activity-query";
import { EDITORIAL_EMPTY } from "@/lib/editorial-design-system";
import { WORKSPACE_PANEL_SURFACE } from "@/lib/workspace-design-system";
import type { ActionStatus, Activity } from "@/types/activity";
import type { SharePointPerson } from "@/types/company";
import {
  WorkspaceTable,
  WorkspaceTableBody,
  WorkspaceTableBodyCell,
  WorkspaceTableBodyRow,
  WorkspaceTableHead,
  WorkspaceTableHeadCell,
  WorkspaceTableHeadRow,
} from "@/components/ui/workspace-table";

const ATTENTION_DOT = {
  overdue: "bg-thermal-red",
  due_today: "bg-upcycle-orange",
  attention: "bg-upcycle-orange",
  completed: "bg-emerald-600",
  cancelled: "bg-carbon-blue/30",
  on_track: "bg-emerald-500",
} as const;

const STATUS_BADGE: Record<ActionStatus, string> = {
  Planned: "border-carbon-blue/15 bg-carbon-blue/[0.04] text-carbon-blue/75",
  Open: "border-sky-500/25 bg-sky-500/[0.08] text-sky-800",
  "In Progress": "border-upcycle-orange/30 bg-upcycle-orange/[0.08] text-upcycle-orange",
  Waiting: "border-amber-500/30 bg-amber-500/[0.1] text-amber-800",
  Completed: "border-emerald-600/25 bg-emerald-500/[0.08] text-emerald-800",
  Cancelled: "border-carbon-blue/15 bg-carbon-blue/[0.04] text-carbon-blue/45 line-through",
};

const DESC_FIRST_SORTS: ReadonlySet<ActivitySortKey> = new Set([
  "activityDate",
  "attention",
  "priority",
  "activityId",
]);

export function ActivityIntelligentTable({
  rows,
  groups,
  primaryFocusActivityId,
  selectedActivityId,
  onSelect,
  onOpen,
  embedded = false,
  assigneeOptions = [],
  onAssigneeChange,
  onSharedWithChange,
  currentUser,
  onToggleComplete,
  sort,
  onSortChange,
  columnVisibility,
}: {
  rows: ActivityReviewRow[];
  groups?: ActivityRowGroup[];
  primaryFocusActivityId?: string | null;
  selectedActivityId?: string | null;
  /** Row click handler (opens quick-peek drawer when provided). */
  onSelect?: (activityId: string) => void;
  /** Fallback click handler when onSelect is not provided. */
  onOpen?: (activityId: string) => void;
  embedded?: boolean;
  assigneeOptions?: SharePointPerson[];
  onAssigneeChange?: (
    activity: Activity,
    assignee: SharePointPerson,
  ) => void | Promise<void>;
  onSharedWithChange?: (
    activity: Activity,
    sharedWith: SharePointPerson[],
  ) => void | Promise<void>;
  currentUser?: SharePointPerson | null;
  onToggleComplete?: (activity: Activity, completed: boolean) => void | Promise<void>;
  sort?: ActivitySort | null;
  onSortChange?: (next: ActivitySort) => void;
  columnVisibility?: ActivityListColumnVisibility;
}) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  if (rows.length === 0) {
    return (
      <div className={`px-6 py-12 text-center ${EDITORIAL_EMPTY}`}>
        <p>No activities match the current filters.</p>
        <p className="mt-1 text-[12px] text-carbon-blue/45">
          Try clearing a filter, switching to All Activities, or widening the date range.
        </p>
      </div>
    );
  }

  const vis = columnVisibility ?? {
    activityId: false,
    contact: false,
    priority: false,
    outcome: false,
    summary: false,
    signals: false,
  };

  const handleSortClick = (key: ActivitySortKey) => {
    if (!onSortChange) return;
    if (sort?.key === key) {
      onSortChange({ key, dir: sort.dir === "asc" ? "desc" : "asc" });
      return;
    }
    onSortChange({ key, dir: DESC_FIRST_SORTS.has(key) ? "desc" : "asc" });
  };

  const dirFor = (key: ActivitySortKey): "asc" | "desc" | null =>
    sort?.key === key ? sort.dir : null;

  const colCount =
    6 +
    (vis.activityId ? 1 : 0) +
    (vis.contact ? 1 : 0) +
    (vis.priority ? 1 : 0) +
    (vis.outcome ? 1 : 0) +
    (vis.summary ? 1 : 0) +
    (vis.signals ? 1 : 0);

  const effectiveGroups: ActivityRowGroup[] =
    groups && groups.length > 0 ? groups : [{ id: "all", label: "", rows }];

  const toggleGroup = (id: string) =>
    setCollapsedGroups((curr) => ({ ...curr, [id]: !curr[id] }));

  const handleRowActivate = (activityId: string) => {
    if (onSelect) onSelect(activityId);
    else onOpen?.(activityId);
  };

  const table = (
    <div className="w-full">
      <WorkspaceTable freezeHeader className="min-w-[860px] table-auto">
        <WorkspaceTableHead>
          <WorkspaceTableHeadRow>
            {vis.activityId ? (
              <WorkspaceTableHeadCell
                className="w-[92px]"
                sortDirection={dirFor("activityId")}
                onSort={onSortChange ? () => handleSortClick("activityId") : undefined}
              >
                ID
              </WorkspaceTableHeadCell>
            ) : null}
            <WorkspaceTableHeadCell
              className="min-w-[260px]"
              sortDirection={dirFor("subject")}
              onSort={onSortChange ? () => handleSortClick("subject") : undefined}
            >
              Activity
            </WorkspaceTableHeadCell>
            <WorkspaceTableHeadCell
              className="w-[140px]"
              sortDirection={dirFor("activityDate")}
              onSort={onSortChange ? () => handleSortClick("activityDate") : undefined}
            >
              Date
            </WorkspaceTableHeadCell>
            <WorkspaceTableHeadCell
              className="min-w-[190px]"
              sortDirection={dirFor("status")}
              onSort={onSortChange ? () => handleSortClick("status") : undefined}
            >
              Status &amp; signal
            </WorkspaceTableHeadCell>
            {vis.contact ? (
              <WorkspaceTableHeadCell className="w-[140px]">Contact</WorkspaceTableHeadCell>
            ) : null}
            {vis.priority ? (
              <WorkspaceTableHeadCell
                className="w-[95px]"
                sortDirection={dirFor("priority")}
                onSort={onSortChange ? () => handleSortClick("priority") : undefined}
              >
                Priority
              </WorkspaceTableHeadCell>
            ) : null}
            {vis.outcome ? (
              <WorkspaceTableHeadCell className="w-[100px]">Outcome</WorkspaceTableHeadCell>
            ) : null}
            {vis.summary ? (
              <WorkspaceTableHeadCell className="min-w-[200px]">Summary</WorkspaceTableHeadCell>
            ) : null}
            {vis.signals ? (
              <WorkspaceTableHeadCell className="w-[110px]">Signals</WorkspaceTableHeadCell>
            ) : null}
            <WorkspaceTableHeadCell className="min-w-[180px]">Next step / Outcome</WorkspaceTableHeadCell>
            <WorkspaceTableHeadCell
              align="right"
              className="w-[108px]"
              sortDirection={dirFor("dueDate")}
              onSort={onSortChange ? () => handleSortClick("dueDate") : undefined}
            >
              Due
            </WorkspaceTableHeadCell>
            <WorkspaceTableHeadCell
              className="w-[165px]"
              sortDirection={dirFor("owner")}
              onSort={onSortChange ? () => handleSortClick("owner") : undefined}
            >
              Team
            </WorkspaceTableHeadCell>
          </WorkspaceTableHeadRow>
        </WorkspaceTableHead>

        <WorkspaceTableBody>
          {effectiveGroups.map((group) => {
            const showGroupHeader = Boolean(group.label);
            const collapsed = Boolean(collapsedGroups[group.id]);

            return (
              <Fragment key={group.id}>
                {showGroupHeader ? (
                  <tr className="border-b border-carbon-blue/10 bg-carbon-blue/[0.03]">
                    <td colSpan={colCount} className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        className="flex w-full items-center gap-2 text-left text-[11px] font-bold uppercase tracking-[0.12em] text-carbon-blue/75 hover:text-carbon-blue"
                      >
                        {collapsed ? (
                          <ChevronRight className="size-3.5" strokeWidth={2} />
                        ) : (
                          <ChevronDown className="size-3.5" strokeWidth={2} />
                        )}
                        <span>{group.label}</span>
                        <span className="tabular-nums font-semibold text-carbon-blue/50">
                          ({group.rows.length})
                        </span>
                      </button>
                    </td>
                  </tr>
                ) : null}

                {!collapsed
                  ? group.rows.map((row) => (
                      <ActivityIntelligentTableRow
                        key={row.id}
                        row={row}
                        primaryFocusActivityId={primaryFocusActivityId}
                        isSelected={selectedActivityId === row.activity.ActivityID}
                        onActivate={handleRowActivate}
                        assigneeOptions={assigneeOptions}
                        onAssigneeChange={onAssigneeChange}
                        onSharedWithChange={onSharedWithChange}
                        currentUser={currentUser}
                        onToggleComplete={onToggleComplete}
                        visibility={vis}
                      />
                    ))
                  : null}
              </Fragment>
            );
          })}
        </WorkspaceTableBody>
      </WorkspaceTable>
    </div>
  );

  if (embedded) return table;

  return <div className={`${WORKSPACE_PANEL_SURFACE} overflow-hidden p-0`}>{table}</div>;
}

function ActivityIntelligentTableRow({
  row,
  primaryFocusActivityId,
  isSelected,
  onActivate,
  assigneeOptions = [],
  onAssigneeChange,
  onSharedWithChange,
  currentUser,
  onToggleComplete,
  visibility,
}: {
  row: ActivityReviewRow;
  primaryFocusActivityId?: string | null;
  isSelected?: boolean;
  onActivate: (activityId: string) => void;
  assigneeOptions?: SharePointPerson[];
  onAssigneeChange?: (
    activity: Activity,
    assignee: SharePointPerson,
  ) => void | Promise<void>;
  onSharedWithChange?: (
    activity: Activity,
    sharedWith: SharePointPerson[],
  ) => void | Promise<void>;
  currentUser?: SharePointPerson | null;
  onToggleComplete?: (activity: Activity, completed: boolean) => void | Promise<void>;
  visibility: ActivityListColumnVisibility;
}) {
  const isPrimaryFocus = primaryFocusActivityId === row.id;
  const href = `/activities/${row.activity.ActivityID}`;
  const attention = attentionMeta(row);
  const sharedCount = row.activity.SharedWith?.length ?? 0;
  const [editingAssignee, setEditingAssignee] = useState(false);

  return (
    <WorkspaceTableBodyRow
      className={`cursor-pointer ${
        isSelected
          ? "border-l-[3px] border-l-carbon-blue bg-carbon-blue/[0.06]"
          : isPrimaryFocus
            ? "border-l-[3px] border-l-upcycle-orange/70 bg-upcycle-orange/[0.04]"
            : row.priority === "urgent" && !row.isCompleted && !row.isCancelled
              ? "bg-thermal-red/[0.02]"
              : row.requiresAttention && !row.isCompleted && !row.isCancelled
                ? "bg-carbon-blue/[0.015]"
                : undefined
      }`}
      onClick={() => onActivate(row.activity.ActivityID)}
    >
      {visibility.activityId ? (
        <WorkspaceTableBodyCell className="align-top font-mono text-[11px] text-carbon-blue/60">
          {row.activityId}
        </WorkspaceTableBodyCell>
      ) : null}

      <WorkspaceTableBodyCell className="align-top">
        <div className="flex items-start gap-2.5">
          {onToggleComplete ? (
            <input
              type="checkbox"
              checked={row.isCompleted}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) => void onToggleComplete(row.activity, event.target.checked)}
              aria-label={row.isCompleted ? "Mark as not done" : "Mark as done"}
              title={row.isCompleted ? "Done — click to reopen" : "Mark as done"}
              className="mt-1 size-4 shrink-0 cursor-pointer accent-emerald-600"
            />
          ) : null}
          <ActivityTypeIcon type={row.activity.ActivityType} size="sm" />
          <div className={`min-w-0 ${row.isCompleted || row.isCancelled ? "opacity-65" : ""}`}>
            <Link
              href={href}
              onClick={(event) => event.stopPropagation()}
              className={`block text-[13.5px] font-semibold leading-snug text-carbon-blue hover:text-upcycle-orange ${
                row.isCompleted || row.isCancelled ? "line-through" : ""
              }`}
            >
              {row.headline}
            </Link>
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-carbon-blue/65">
              <span className="truncate">
                {[
                  row.companyLabel !== "—" ? row.companyLabel : null,
                  !visibility.contact && row.contactLabel !== "—" ? row.contactLabel : null,
                  row.dealLabel !== "—" ? row.dealLabel : null,
                  row.projectLabel !== "—" ? row.projectLabel : null,
                  row.activity.ActivityType,
                  sharedCount > 0 ? `Shared: ${sharedCount}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {row.activity.TeamsJoinUrl ? (
                <a
                  href={row.activity.TeamsJoinUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => event.stopPropagation()}
                  title="Join Teams meeting"
                  className="inline-flex shrink-0 items-center gap-0.5 border border-carbon-blue/15 bg-white px-1.5 py-0.2 text-[10px] font-semibold text-carbon-blue/75 hover:border-upcycle-orange hover:text-upcycle-orange"
                >
                  <Video className="size-2.5" strokeWidth={2} />
                  Teams
                </a>
              ) : null}
            </p>
          </div>
        </div>
      </WorkspaceTableBodyCell>

      <WorkspaceTableBodyCell className="align-top whitespace-nowrap text-[12px] text-carbon-blue/75 tabular-nums">
        {row.activity.ActivityDate
          ? formatActivityDateTime(row.activity.ActivityDate, row.activity.ActivityEndDate)
          : "—"}
      </WorkspaceTableBodyCell>

      <WorkspaceTableBodyCell className="align-top">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <span
              className={`size-2 shrink-0 rounded-full ${ATTENTION_DOT[attention.tone]}`}
              title={attention.label}
              aria-label={attention.label}
              role="img"
            />
            <span
              className={`inline-flex border px-1.5 py-0.5 text-[10.5px] font-semibold leading-none ${
                STATUS_BADGE[row.activity.ActionStatus] ?? STATUS_BADGE.Planned
              }`}
            >
              {row.activity.ActionStatus}
            </span>
          </div>
          {!row.isCompleted && !row.isCancelled ? (
            <p className="line-clamp-2 text-[12px] leading-snug text-carbon-blue/75">
              {row.blockingProgress}
            </p>
          ) : row.summaryText ? (
            <p className="line-clamp-2 text-[12px] leading-snug text-carbon-blue/55">
              {row.summaryText}
            </p>
          ) : null}
        </div>
      </WorkspaceTableBodyCell>

      {visibility.contact ? (
        <WorkspaceTableBodyCell className="align-top text-[12px] text-carbon-blue/75">
          {row.contactLabel}
        </WorkspaceTableBodyCell>
      ) : null}

      {visibility.priority ? (
        <WorkspaceTableBodyCell className="align-top text-[12px]">
          <span
            className={
              row.activity.Priority === "Urgent"
                ? "font-semibold text-thermal-red"
                : row.activity.Priority === "High"
                  ? "font-semibold text-upcycle-orange"
                  : "text-carbon-blue/65"
            }
          >
            {row.activity.Priority ?? "Normal"}
          </span>
        </WorkspaceTableBodyCell>
      ) : null}

      {visibility.outcome ? (
        <WorkspaceTableBodyCell className="align-top text-[12px] text-carbon-blue/70">
          {row.activity.ActionOutcome || "—"}
        </WorkspaceTableBodyCell>
      ) : null}

      {visibility.summary ? (
        <WorkspaceTableBodyCell className="align-top">
          <p className="line-clamp-2 text-[12px] leading-relaxed text-carbon-blue/75">
            {row.summaryText || "—"}
          </p>
        </WorkspaceTableBodyCell>
      ) : null}

      {visibility.signals ? (
        <WorkspaceTableBodyCell className="align-top">
          <div className="flex items-center gap-2 text-[11px] text-carbon-blue/65">
            {row.riskCount > 0 ? (
              <span className="inline-flex items-center gap-0.5 font-semibold text-thermal-red">
                <AlertTriangle className="size-3" strokeWidth={2} />
                {row.riskCount}
              </span>
            ) : null}
            {row.linkedDocCount > 0 ? (
              <span className="inline-flex items-center gap-0.5">
                <FileText className="size-3" strokeWidth={1.75} />
                {row.linkedDocCount}
              </span>
            ) : null}
            {row.riskCount === 0 && row.linkedDocCount === 0 ? "—" : null}
          </div>
        </WorkspaceTableBodyCell>
      ) : null}

      <WorkspaceTableBodyCell className="align-top">
        {row.recommendedAction ? (
          <p
            className={`line-clamp-2 text-[12.5px] leading-snug ${
              row.isCompleted || row.isCancelled
                ? "text-carbon-blue/60"
                : "text-carbon-blue/85"
            }`}
          >
            {row.recommendedAction}
          </p>
        ) : (
          <span className="text-[12px] text-carbon-blue/35">—</span>
        )}
      </WorkspaceTableBodyCell>

      <WorkspaceTableBodyCell className="text-right align-top whitespace-nowrap">
        <DueLabel row={row} />
      </WorkspaceTableBodyCell>

      <WorkspaceTableBodyCell className="align-top overflow-visible">
        <div
          className="flex flex-col items-start gap-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          {onAssigneeChange && assigneeOptions.length > 0 && editingAssignee ? (
            <TaskAssigneeSelect
              value={row.activity.ActivityOwner}
              onChange={(next) => {
                setEditingAssignee(false);
                void onAssigneeChange(row.activity, next);
              }}
              options={assigneeOptions}
              label="Give to"
              compact
            />
          ) : onAssigneeChange && assigneeOptions.length > 0 ? (
            <button
              type="button"
              onClick={() => setEditingAssignee(true)}
              title="Click to assign or change owner"
              className={`max-w-full truncate border px-2 py-0.5 text-[12px] transition-colors ${
                row.activity.ActivityOwner?.Title
                  ? "border-carbon-blue/12 bg-carbon-blue/[0.025] font-medium text-carbon-blue/80 hover:border-upcycle-orange/40 hover:text-carbon-blue"
                  : "border-dashed border-carbon-blue/15 text-carbon-blue/45 hover:border-upcycle-orange/40 hover:text-upcycle-orange"
              }`}
            >
              {row.activity.ActivityOwner?.Title || "Assign…"}
            </button>
          ) : row.activity.ActivityOwner?.Title ? (
            <span className="text-[12px] text-carbon-blue/70">
              {row.activity.ActivityOwner.Title}
            </span>
          ) : (
            <span className="text-[12px] text-carbon-blue/40">Unassigned</span>
          )}
          {row.activity.ActivityType === "Task" &&
          onSharedWithChange &&
          assigneeOptions.length > 0 ? (
            <TaskShareControl
              activity={row.activity}
              options={assigneeOptions}
              currentUser={currentUser}
              onSharedWithChange={(sharedWith) =>
                void onSharedWithChange(row.activity, sharedWith)
              }
              compact
            />
          ) : null}
        </div>
      </WorkspaceTableBodyCell>
    </WorkspaceTableBodyRow>
  );
}

function DueLabel({ row }: { row: ActivityReviewRow }) {
  if (!row.timingLabel) {
    return <span className="text-[12px] text-carbon-blue/35">—</span>;
  }
  const className =
    row.isCompleted || row.isCancelled
      ? "text-carbon-blue/45"
      : row.priority === "urgent"
        ? "text-thermal-red font-semibold"
        : row.priority === "high"
          ? "text-upcycle-orange font-medium"
          : "text-carbon-blue/70";

  return <span className={`text-[12.5px] tabular-nums ${className}`}>{row.timingLabel}</span>;
}

function attentionMeta(row: ActivityReviewRow): {
  label: string;
  tone: keyof typeof ATTENTION_DOT;
} {
  if (row.isCompleted) return { label: "Completed", tone: "completed" };
  if (row.isCancelled) return { label: "Cancelled", tone: "cancelled" };
  if (row.isOverdue || row.timingLabel === "Overdue") {
    return { label: "Overdue", tone: "overdue" };
  }
  if (row.isDueToday || row.timingLabel === "Due today") {
    return { label: "Due today", tone: "due_today" };
  }
  if (row.requiresAttention) {
    return { label: "Needs attention", tone: "attention" };
  }
  return { label: "On track", tone: "on_track" };
}
