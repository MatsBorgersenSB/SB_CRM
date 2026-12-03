"use client";

import { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle, FileText, Video } from "lucide-react";
import { ActivityTypeIcon } from "@/components/activities/activity-type-icon";
import { formatActivityDateTime, formatDueDate } from "@/lib/activity-utils";
import type { ActivityReviewRow } from "@/lib/activity-query";
import type { Activity } from "@/types/activity";

type AgendaItem = {
  row: ActivityReviewRow;
  missingNotes: boolean;
};

type AgendaSection = {
  id: string;
  label: string;
  tone: "overdue" | "today" | "upcoming" | "history";
  items: AgendaItem[];
};

function startOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function isMeetingType(type: Activity["ActivityType"]): boolean {
  return type === "Meeting" || type === "Teams Meeting" || type === "Site Visit";
}

function needsPostMeetingNotes(row: ActivityReviewRow, nowMs: number): boolean {
  if (!isMeetingType(row.activity.ActivityType)) return false;
  if (row.activityDateMs >= nowMs) return false;
  const hasDecisions = (row.activity.KeyDecisions?.length ?? 0) > 0;
  const hasActions = (row.activity.AgreedActions?.length ?? 0) > 0;
  const hasOutcome = Boolean(row.activity.ActionOutcome?.trim());
  const summary = row.activity.Summary?.trim() ?? "";
  const subject = row.activity.Subject?.trim() ?? "";
  const hasRealSummary = Boolean(summary && summary.toLowerCase() !== subject.toLowerCase());
  return !hasDecisions && !hasActions && !hasOutcome && !hasRealSummary;
}

export function ActivityAgendaView({
  rows,
  selectedActivityId,
  onSelect,
  onToggleComplete,
}: {
  rows: ActivityReviewRow[];
  selectedActivityId?: string | null;
  onSelect: (activityId: string) => void;
  onToggleComplete?: (activity: Activity, completed: boolean) => void | Promise<void>;
}) {
  const sections = useMemo<AgendaSection[]>(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const todayMs = startOfDayMs(now);
    const tomorrowMs = todayMs + 86_400_000;
    const dayAfterTomorrowMs = todayMs + 2 * 86_400_000;
    const nextWeekMs = todayMs + 7 * 86_400_000;

    const overdue: ActivityReviewRow[] = [];
    const today: ActivityReviewRow[] = [];
    const tomorrow: ActivityReviewRow[] = [];
    const thisWeek: ActivityReviewRow[] = [];
    const later: ActivityReviewRow[] = [];
    const history: ActivityReviewRow[] = [];

    for (const row of rows) {
      if (row.isCompleted || row.isCancelled) {
        history.push(row);
        continue;
      }
      if (row.isOverdue) {
        overdue.push(row);
        continue;
      }
      const refMs = row.dueDateMs ?? row.activityDateMs;
      if (!Number.isFinite(refMs) || refMs < todayMs) {
        if (row.activityDateMs < nowMs) overdue.push(row);
        else later.push(row);
        continue;
      }
      if (refMs < tomorrowMs) today.push(row);
      else if (refMs < dayAfterTomorrowMs) tomorrow.push(row);
      else if (refMs < nextWeekMs) thisWeek.push(row);
      else later.push(row);
    }

    const bySoonest = (a: ActivityReviewRow, b: ActivityReviewRow) =>
      (a.dueDateMs ?? a.activityDateMs) - (b.dueDateMs ?? b.activityDateMs);
    const byNewest = (a: ActivityReviewRow, b: ActivityReviewRow) =>
      b.activityDateMs - a.activityDateMs;

    overdue.sort(bySoonest);
    today.sort(bySoonest);
    tomorrow.sort(bySoonest);
    thisWeek.sort(bySoonest);
    later.sort(bySoonest);
    history.sort(byNewest);

    const candidate: Array<{
      id: string;
      label: string;
      tone: AgendaSection["tone"];
      rows: ActivityReviewRow[];
    }> = [
      { id: "overdue", label: "Overdue & Needs Attention", tone: "overdue", rows: overdue },
      { id: "today", label: "Today", tone: "today", rows: today },
      { id: "tomorrow", label: "Tomorrow", tone: "upcoming", rows: tomorrow },
      { id: "this_week", label: "Next 7 Days", tone: "upcoming", rows: thisWeek },
      { id: "later", label: "Later", tone: "upcoming", rows: later },
      { id: "history", label: "Completed & History", tone: "history", rows: history },
    ];

    return candidate
      .filter((section) => section.rows.length > 0)
      .map((section) => ({
        id: section.id,
        label: section.label,
        tone: section.tone,
        items: section.rows.map((row) => ({
          row,
          missingNotes: needsPostMeetingNotes(row, nowMs),
        })),
      }));
  }, [rows]);

  if (rows.length === 0) {
    return (
      <div className="px-6 py-12 text-center text-sm text-carbon-blue/55">
        No activities match the current filters.
      </div>
    );
  }

  return (
    <div className="divide-y divide-carbon-blue/10">
      {sections.map((section) => (
        <section key={section.id} className="px-4 py-4 sm:px-5">
          <header className="mb-2.5 flex items-center justify-between">
            <h3
              className={`text-[11px] font-bold uppercase tracking-[0.12em] ${
                section.tone === "overdue"
                  ? "text-thermal-red"
                  : section.tone === "today"
                    ? "text-upcycle-orange"
                    : section.tone === "history"
                      ? "text-carbon-blue/50"
                      : "text-carbon-blue/75"
              }`}
            >
              {section.label}
              <span className="ml-1.5 font-semibold tabular-nums opacity-70">
                ({section.items.length})
              </span>
            </h3>
          </header>

          <ul className="divide-y divide-carbon-blue/8 border border-carbon-blue/10 bg-white">
            {section.items.map(({ row, missingNotes }) => {
              const selected = selectedActivityId === row.activity.ActivityID;
              const metaParts = [
                row.companyLabel !== "—" ? row.companyLabel : null,
                row.contactLabel !== "—" ? row.contactLabel : null,
                row.dealLabel !== "—" ? row.dealLabel : null,
                row.activity.ActivityType,
                row.ownerLabel !== "Unassigned" ? row.ownerLabel : null,
              ].filter(Boolean);

              return (
                <li
                  key={row.id}
                  onClick={() => onSelect(row.activity.ActivityID)}
                  className={`flex cursor-pointer items-start gap-3 px-3.5 py-2.5 transition-colors hover:bg-carbon-blue/[0.025] ${
                    selected
                      ? "border-l-[3px] border-l-carbon-blue bg-carbon-blue/[0.05]"
                      : section.tone === "overdue"
                        ? "border-l-[3px] border-l-thermal-red/70 bg-thermal-red/[0.015]"
                        : ""
                  }`}
                >
                  {onToggleComplete ? (
                    <input
                      type="checkbox"
                      checked={row.isCompleted}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => void onToggleComplete(row.activity, e.target.checked)}
                      aria-label={row.isCompleted ? "Mark not done" : "Mark done"}
                      className="mt-1 size-4 shrink-0 cursor-pointer accent-emerald-600"
                    />
                  ) : null}

                  <ActivityTypeIcon type={row.activity.ActivityType} size="sm" />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/activities/${row.activity.ActivityID}`}
                        onClick={(e) => e.stopPropagation()}
                        className={`truncate text-[13.5px] font-semibold text-carbon-blue hover:text-upcycle-orange ${
                          row.isCompleted || row.isCancelled ? "line-through opacity-60" : ""
                        }`}
                      >
                        {row.headline}
                      </Link>
                      {missingNotes ? (
                        <Link
                          href={`/activities/${row.activity.ActivityID}`}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 border border-upcycle-orange/35 bg-upcycle-orange/[0.08] px-1.5 py-0.5 text-[10.5px] font-semibold text-upcycle-orange hover:bg-upcycle-orange/15"
                        >
                          <FileText className="size-2.5" strokeWidth={2} />
                          Capture notes
                        </Link>
                      ) : null}
                      {row.riskCount > 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-thermal-red">
                          <AlertTriangle className="size-3" strokeWidth={2} />
                          {row.riskCount}
                        </span>
                      ) : null}
                    </div>

                    <p className="mt-0.5 truncate text-[12px] text-carbon-blue/60">
                      {metaParts.join(" · ")}
                    </p>

                    {row.recommendedAction ? (
                      <p className="mt-1 line-clamp-1 text-[12px] text-carbon-blue/75">
                        {row.recommendedAction}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5 text-right">
                    <span className="whitespace-nowrap text-[12px] font-medium text-carbon-blue/75 tabular-nums">
                      {formatActivityDateTime(
                        row.activity.ActivityDate,
                        row.activity.ActivityEndDate,
                      )}
                    </span>
                    {row.activity.NextActionDate && !row.isCompleted ? (
                      <span
                        className={`text-[11px] tabular-nums ${
                          row.isOverdue
                            ? "font-semibold text-thermal-red"
                            : "text-carbon-blue/55"
                        }`}
                      >
                        Due {formatDueDate(row.activity.NextActionDate)}
                      </span>
                    ) : null}
                    {row.activity.TeamsJoinUrl && !row.isCompleted ? (
                      <a
                        href={row.activity.TeamsJoinUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2 py-0.5 text-[11px] font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
                      >
                        <Video className="size-3" strokeWidth={2} />
                        Join Teams
                      </a>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
