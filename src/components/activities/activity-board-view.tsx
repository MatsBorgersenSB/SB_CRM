"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Video } from "lucide-react";
import { ActivityTypeIcon } from "@/components/activities/activity-type-icon";
import { formatActivityDateTime, formatDueDate } from "@/lib/activity-utils";
import type { ActivityReviewRow } from "@/lib/activity-query";
import { ACTION_STATUSES, type ActionStatus, type Activity } from "@/types/activity";

type BoardColumn = {
  id: string;
  label: string;
  accent: string;
  targetStatus?: ActionStatus;
  rows: ActivityReviewRow[];
};

export function ActivityBoardView({
  rows,
  selectedActivityId,
  onSelect,
  onStatusChange,
}: {
  rows: ActivityReviewRow[];
  selectedActivityId?: string | null;
  onSelect: (activityId: string) => void;
  onStatusChange?: (activity: Activity, nextStatus: ActionStatus) => void | Promise<void>;
}) {
  const columns = useMemo<BoardColumn[]>(() => {
    const overdue: ActivityReviewRow[] = [];
    const planned: ActivityReviewRow[] = [];
    const inProgress: ActivityReviewRow[] = [];
    const waiting: ActivityReviewRow[] = [];
    const completed: ActivityReviewRow[] = [];

    for (const row of rows) {
      if (row.isCompleted || row.isCancelled) {
        completed.push(row);
      } else if (row.isOverdue) {
        overdue.push(row);
      } else if (row.activity.ActionStatus === "Waiting") {
        waiting.push(row);
      } else if (
        row.activity.ActionStatus === "In Progress" ||
        row.activity.ActionStatus === "Open"
      ) {
        inProgress.push(row);
      } else {
        planned.push(row);
      }
    }

    return [
      {
        id: "overdue",
        label: "Overdue",
        accent: "border-t-thermal-red",
        rows: overdue,
      },
      {
        id: "planned",
        label: "Planned",
        accent: "border-t-carbon-blue/50",
        targetStatus: "Planned",
        rows: planned,
      },
      {
        id: "in_progress",
        label: "Open & In Progress",
        accent: "border-t-upcycle-orange",
        targetStatus: "In Progress",
        rows: inProgress,
      },
      {
        id: "waiting",
        label: "Waiting",
        accent: "border-t-amber-500",
        targetStatus: "Waiting",
        rows: waiting,
      },
      {
        id: "completed",
        label: "Completed",
        accent: "border-t-emerald-600",
        targetStatus: "Completed",
        rows: completed,
      },
    ];
  }, [rows]);

  if (rows.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-carbon-blue/55">
        No activities match the current filters.
      </div>
    );
  }

  return (
    <div className="grid gap-3 bg-carbon-blue/[0.02] p-4 sm:grid-cols-2 lg:grid-cols-5">
      {columns.map((column) => (
        <section
          key={column.id}
          className={`flex min-h-[16rem] flex-col border border-carbon-blue/10 border-t-2 bg-white ${column.accent}`}
        >
          <header className="flex items-center justify-between border-b border-carbon-blue/8 px-3 py-2">
            <h3 className="text-[11px] font-bold uppercase tracking-[0.1em] text-carbon-blue/75">
              {column.label}
            </h3>
            <span className="border border-carbon-blue/10 bg-carbon-blue/[0.03] px-1.5 py-0.5 text-[11px] font-semibold text-carbon-blue/65 tabular-nums">
              {column.rows.length}
            </span>
          </header>

          <div className="flex flex-1 flex-col gap-2 p-2.5">
            {column.rows.length === 0 ? (
              <p className="py-6 text-center text-[11.5px] text-carbon-blue/40">None</p>
            ) : (
              column.rows.map((row) => {
                const selected = selectedActivityId === row.activity.ActivityID;
                return (
                  <article
                    key={row.id}
                    onClick={() => onSelect(row.activity.ActivityID)}
                    className={`cursor-pointer border p-2.5 transition-colors hover:border-upcycle-orange/40 ${
                      selected
                        ? "border-carbon-blue bg-carbon-blue/[0.04]"
                        : "border-carbon-blue/10 bg-white"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <ActivityTypeIcon type={row.activity.ActivityType} size="sm" />
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/activities/${row.activity.ActivityID}`}
                          onClick={(e) => e.stopPropagation()}
                          className={`block text-[12.5px] font-semibold leading-snug text-carbon-blue hover:text-upcycle-orange ${
                            row.isCompleted ? "line-through opacity-65" : ""
                          }`}
                        >
                          {row.headline}
                        </Link>
                        {row.companyLabel !== "—" ? (
                          <p className="mt-0.5 truncate text-[11px] text-carbon-blue/60">
                            {row.companyLabel}
                            {row.contactLabel !== "—" ? ` · ${row.contactLabel}` : ""}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-carbon-blue/55">
                      <span className="tabular-nums">
                        {formatActivityDateTime(
                          row.activity.ActivityDate,
                          row.activity.ActivityEndDate,
                        )}
                      </span>
                      {row.activity.NextActionDate && !row.isCompleted ? (
                        <span
                          className={`tabular-nums ${
                            row.isOverdue ? "font-semibold text-thermal-red" : ""
                          }`}
                        >
                          {row.isOverdue
                            ? "Overdue"
                            : `Due ${formatDueDate(row.activity.NextActionDate)}`}
                        </span>
                      ) : null}
                    </div>

                    <div
                      className="mt-2 flex items-center justify-between gap-2 border-t border-carbon-blue/8 pt-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="truncate text-[11px] text-carbon-blue/60">
                        {row.ownerLabel}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {row.activity.TeamsJoinUrl && !row.isCompleted ? (
                          <a
                            href={row.activity.TeamsJoinUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Join Teams"
                            className="border border-carbon-blue/15 p-1 text-carbon-blue/70 hover:border-upcycle-orange hover:text-upcycle-orange"
                          >
                            <Video className="size-3" strokeWidth={2} />
                          </a>
                        ) : null}
                        {onStatusChange ? (
                          <select
                            aria-label={`Change status for ${row.headline}`}
                            value={row.activity.ActionStatus}
                            onChange={(e) =>
                              void onStatusChange(row.activity, e.target.value as ActionStatus)
                            }
                            className="border border-carbon-blue/12 bg-carbon-blue/[0.02] px-1.5 py-0.5 text-[10.5px] font-medium text-carbon-blue/75 outline-none hover:border-upcycle-orange/40"
                          >
                            {ACTION_STATUSES.map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
