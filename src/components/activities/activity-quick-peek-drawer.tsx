"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  MapPin,
  Users,
  Video,
  X,
} from "lucide-react";
import { ActivityTypeIcon } from "@/components/activities/activity-type-icon";
import { TaskAssigneeSelect } from "@/components/activities/task-assignee-select";
import { TaskShareControl } from "@/components/activities/task-share-control";
import { useEscapeKey } from "@/hooks/use-escape-key";
import { formatActivityDateTime, formatDueDate } from "@/lib/activity-utils";
import type { ActivityReviewRow } from "@/lib/activity-query";
import { ACTION_STATUSES, type ActionStatus, type Activity } from "@/types/activity";
import type { SharePointPerson } from "@/types/company";

type ActivityQuickPeekDrawerProps = {
  row: ActivityReviewRow | null;
  index: number;
  total: number;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToggleComplete?: (activity: Activity, completed: boolean) => void | Promise<void>;
  onStatusChange?: (activity: Activity, status: ActionStatus) => void | Promise<void>;
  assigneeOptions?: SharePointPerson[];
  onAssigneeChange?: (activity: Activity, assignee: SharePointPerson) => void | Promise<void>;
  onSharedWithChange?: (activity: Activity, sharedWith: SharePointPerson[]) => void | Promise<void>;
  currentUser?: SharePointPerson | null;
};

export function ActivityQuickPeekDrawer({
  row,
  index,
  total,
  onClose,
  onPrevious,
  onNext,
  onToggleComplete,
  onStatusChange,
  assigneeOptions = [],
  onAssigneeChange,
  onSharedWithChange,
  currentUser,
}: ActivityQuickPeekDrawerProps) {
  useEscapeKey(Boolean(row), onClose);

  if (!row) return null;

  const { activity } = row;
  const fullHref = `/activities/${activity.ActivityID}`;
  const hasPrev = index > 0;
  const hasNext = index >= 0 && index < total - 1;

  return (
    <aside
      aria-label={`Activity preview: ${row.headline}`}
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l border-carbon-blue/15 bg-white shadow-2xl"
    >
      {/* Top control bar */}
      <div className="flex items-center justify-between gap-2 border-b border-carbon-blue/10 bg-carbon-blue/[0.02] px-5 py-3">
        <div className="flex items-center gap-2">
          <span className="border border-carbon-blue/15 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-carbon-blue/75">
            {activity.ActivityID}
          </span>
          <span className="text-[11px] text-carbon-blue/55 tabular-nums">
            {index + 1} of {total}
          </span>
          <div className="inline-flex border border-carbon-blue/12 bg-white">
            <button
              type="button"
              onClick={onPrevious}
              disabled={!hasPrev}
              aria-label="Previous activity (k)"
              title="Previous activity (k)"
              className="p-1 text-carbon-blue/70 hover:bg-carbon-blue/[0.05] disabled:opacity-30"
            >
              <ChevronUp className="size-3.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="Next activity (j)"
              title="Next activity (j)"
              className="border-l border-carbon-blue/12 p-1 text-carbon-blue/70 hover:bg-carbon-blue/[0.05] disabled:opacity-30"
            >
              <ChevronDown className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={fullHref}
            className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2.5 py-1 text-[12px] font-semibold text-carbon-blue transition-colors hover:border-upcycle-orange hover:text-upcycle-orange"
          >
            Open workspace
            <ArrowUpRight className="size-3.5" strokeWidth={2} />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview (Esc)"
            className="p-1.5 text-carbon-blue/55 hover:bg-carbon-blue/[0.06] hover:text-carbon-blue"
          >
            <X className="size-4" strokeWidth={2} />
          </button>
        </div>
      </div>

      {/* Scrollable content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="flex items-start gap-3">
          <ActivityTypeIcon type={activity.ActivityType} size="md" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/55">
              {activity.ActivityType}
              {activity.Priority ? ` · ${activity.Priority} priority` : ""}
              {activity.ActionOutcome ? ` · ${activity.ActionOutcome}` : ""}
            </p>
            <h3
              className={`mt-0.5 text-base font-semibold leading-snug text-carbon-blue ${
                row.isCompleted ? "line-through opacity-65" : ""
              }`}
            >
              {row.headline}
            </h3>
          </div>
        </div>

        {/* Inline quick actions */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5 border-y border-carbon-blue/10 py-3">
          {onToggleComplete ? (
            <button
              type="button"
              onClick={() => void onToggleComplete(activity, !row.isCompleted)}
              className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                row.isCompleted
                  ? "border-emerald-600/30 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                  : "border-carbon-blue/15 bg-white text-carbon-blue hover:border-emerald-600/40 hover:text-emerald-700"
              }`}
            >
              <CheckCircle2 className="size-3.5" strokeWidth={2} />
              {row.isCompleted ? "Completed" : "Mark done"}
            </button>
          ) : null}

          {onStatusChange ? (
            <label className="inline-flex items-center gap-1.5 text-[12px] text-carbon-blue/65">
              <span className="sr-only">Status</span>
              <select
                aria-label="Activity status"
                value={activity.ActionStatus}
                onChange={(e) =>
                  void onStatusChange(activity, e.target.value as ActionStatus)
                }
                className="h-7 border border-carbon-blue/15 bg-white px-2 text-[12px] font-semibold text-carbon-blue outline-none focus:border-upcycle-orange/40"
              >
                {ACTION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {activity.TeamsJoinUrl ? (
            <a
              href={activity.TeamsJoinUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 border border-indigo-500/25 bg-indigo-50 px-2.5 py-1 text-[12px] font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              <Video className="size-3.5" strokeWidth={2} />
              Join Teams
            </a>
          ) : null}
        </div>

        {/* Key Metadata Grid */}
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[12px]">
          <div>
            <dt className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              <CalendarDays className="size-3" strokeWidth={1.75} />
              Activity date
            </dt>
            <dd className="mt-0.5 font-medium text-carbon-blue tabular-nums">
              {activity.ActivityDate
                ? formatActivityDateTime(activity.ActivityDate, activity.ActivityEndDate)
                : "Not scheduled"}
            </dd>
          </div>

          <div>
            <dt className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              <Clock className="size-3" strokeWidth={1.75} />
              Next action due
            </dt>
            <dd
              className={`mt-0.5 font-medium tabular-nums ${
                row.isOverdue
                  ? "text-thermal-red"
                  : row.isDueToday
                    ? "text-upcycle-orange"
                    : "text-carbon-blue"
              }`}
            >
              {activity.NextActionDate ? formatDueDate(activity.NextActionDate) : "—"}
              {row.isOverdue ? " (Overdue)" : row.isDueToday ? " (Today)" : ""}
            </dd>
          </div>

          <div>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              Company
            </dt>
            <dd className="mt-0.5 font-medium text-carbon-blue">
              {row.companyId ? (
                <Link
                  href={`/companies/${row.companyId}`}
                  className="underline-offset-2 hover:text-upcycle-orange hover:underline"
                >
                  {row.companyLabel}
                </Link>
              ) : (
                row.companyLabel
              )}
            </dd>
          </div>

          <div>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              Opportunity
            </dt>
            <dd className="mt-0.5 font-medium text-carbon-blue">
              {row.dealId ? (
                <Link
                  href={`/opportunities/${row.dealId}`}
                  className="underline-offset-2 hover:text-upcycle-orange hover:underline"
                >
                  {row.dealLabel}
                </Link>
              ) : (
                "—"
              )}
            </dd>
          </div>

          <div>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              Contact
            </dt>
            <dd className="mt-0.5 font-medium text-carbon-blue">{row.contactLabel}</dd>
          </div>

          <div>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              Project
            </dt>
            <dd className="mt-0.5 font-medium text-carbon-blue">
              {activity.ProjectId ? (
                <Link
                  href={`/projects/${activity.ProjectId}`}
                  className="underline-offset-2 hover:text-upcycle-orange hover:underline"
                >
                  {row.projectLabel}
                </Link>
              ) : (
                row.projectLabel
              )}
            </dd>
          </div>
        </dl>

        {/* Owner & Sharing */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-carbon-blue/10 pt-3">
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              Owner
            </span>
            {onAssigneeChange && assigneeOptions.length > 0 ? (
              <TaskAssigneeSelect
                value={activity.ActivityOwner}
                onChange={(next) => void onAssigneeChange(activity, next)}
                options={assigneeOptions}
                label="Owner"
                compact
              />
            ) : (
              <span className="font-medium text-carbon-blue">{row.ownerLabel}</span>
            )}
          </div>

          {activity.ActivityType === "Task" &&
          onSharedWithChange &&
          assigneeOptions.length > 0 ? (
            <TaskShareControl
              activity={activity}
              options={assigneeOptions}
              currentUser={currentUser}
              onSharedWithChange={(sharedWith) =>
                void onSharedWithChange(activity, sharedWith)
              }
              compact
            />
          ) : null}
        </div>

        {/* Why it matters + Next step */}
        <div className="mt-4 space-y-3 border-t border-carbon-blue/10 pt-4">
          <div className="border-l-2 border-upcycle-orange/60 bg-carbon-blue/[0.02] px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
              Why it matters
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-carbon-blue">
              {row.whyItMatters}
            </p>
          </div>

          {activity.NextAction?.trim() ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                Next step
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-carbon-blue">
                {activity.NextAction}
              </p>
            </div>
          ) : null}

          {activity.Summary?.trim() ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                Relationship memory / summary
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-carbon-blue/85">
                {activity.Summary}
              </p>
            </div>
          ) : null}

          {activity.ActivityDescription?.trim() ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                Notes & description
              </p>
              <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-carbon-blue/80">
                {activity.ActivityDescription}
              </p>
            </div>
          ) : null}

          {activity.Risks && activity.Risks.length > 0 ? (
            <div>
              <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-thermal-red">
                <AlertTriangle className="size-3" strokeWidth={2} />
                Risks & blockers ({activity.Risks.length})
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13px] text-carbon-blue">
                {activity.Risks.map((risk, idx) => (
                  <li key={`${idx}-${risk}`}>{risk}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {activity.KeyDecisions && activity.KeyDecisions.length > 0 ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                Key decisions ({activity.KeyDecisions.length})
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[13px] text-carbon-blue/85">
                {activity.KeyDecisions.map((decision, idx) => (
                  <li key={`${idx}-${decision}`}>{decision}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {activity.AgreedActions && activity.AgreedActions.length > 0 ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                Agreed commitments ({activity.AgreedActions.length})
              </p>
              <ul className="mt-1.5 space-y-1 text-[13px] text-carbon-blue/85">
                {activity.AgreedActions.map((action, idx) => (
                  <li key={`${idx}-${action.text}`} className="flex items-baseline justify-between gap-2">
                    <span>• {action.text}</span>
                    {action.dueDate ? (
                      <span className="shrink-0 text-[11px] text-carbon-blue/50 tabular-nums">
                        {formatDueDate(action.dueDate)}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {activity.Stakeholders && activity.Stakeholders.length > 0 ? (
            <div>
              <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                <Users className="size-3" strokeWidth={1.75} />
                Stakeholders ({activity.Stakeholders.length})
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {activity.Stakeholders.map((person, idx) => (
                  <span
                    key={`${idx}-${person.name}`}
                    className="border border-carbon-blue/12 bg-carbon-blue/[0.02] px-2 py-0.5 text-[12px] text-carbon-blue"
                  >
                    {person.name}
                    {person.role ? ` · ${person.role}` : ""}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {activity.LinkedDocuments && activity.LinkedDocuments.length > 0 ? (
            <div>
              <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                <FileText className="size-3" strokeWidth={1.75} />
                Linked documents ({activity.LinkedDocuments.length})
              </p>
              <ul className="mt-1.5 space-y-1 text-[12px] text-carbon-blue/80">
                {activity.LinkedDocuments.map((doc, idx) => (
                  <li key={`${idx}-${doc.Title}`}>
                    {doc.Title}
                    {doc.Revision ? ` (Rev ${doc.Revision})` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {activity.EventDetails ? (
            <div className="border border-carbon-blue/10 bg-carbon-blue/[0.02] p-3">
              <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                <MapPin className="size-3" strokeWidth={1.75} />
                Event details
              </p>
              <div className="mt-1.5 space-y-1 text-[12px] text-carbon-blue/80">
                {activity.EventDetails.location ? (
                  <p>Location: {activity.EventDetails.location}</p>
                ) : null}
                {activity.EventDetails.organizer ? (
                  <p>Organizer: {activity.EventDetails.organizer}</p>
                ) : null}
                {activity.EventDetails.objective ? (
                  <p>Objective: {activity.EventDetails.objective}</p>
                ) : null}
                {activity.EventDetails.website ? (
                  <a
                    href={activity.EventDetails.website}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block font-semibold text-upcycle-orange hover:underline"
                  >
                    Event website ↗
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
