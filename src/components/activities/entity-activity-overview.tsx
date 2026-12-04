"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Video,
} from "lucide-react";
import { ActivityCreateWizard } from "@/components/activities/activity-create-wizard";
import { ActivityTypeIcon } from "@/components/activities/activity-type-icon";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import { useAuth } from "@/context/auth-context";
import {
  formatActivityDateTime,
  formatDueDate,
  isFollowUpOverdue,
  partitionEntityActivities,
} from "@/lib/activity-utils";
import { syncActivityUpdate } from "@/lib/sync-activity";
import type { UntrackedOutlookCalendarEvent } from "@/app/api/m365/calendar/upcoming/route";
import type { Activity, CreateActivityInput } from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { StandardBioUserRecord } from "@/types/user-access";

type EntityActivityOverviewProps = {
  scope: "contact" | "company";
  companyId: string;
  companyName: string;
  companyDomain?: string;
  contactId?: string;
  contactName?: string;
  /** Contact email(s) used to surface untracked Outlook calendar meetings. */
  matchEmails: string[];
  activities: Activity[];
  companies: Company[];
  pipelines: PipelineRow[];
  assignableUsers?: StandardBioUserRecord[];
  onActivityAdded?: (activity: Activity) => void;
  onActivityUpdated?: (activity: Activity) => void;
  /** External request counter to open the Meeting wizard (e.g. from Contact header "Book meeting"). */
  bookMeetingRequestId?: number;
};

function completedOutcomeLine(activity: Activity): string | null {
  if (activity.KeyDecisions?.[0]?.trim()) return activity.KeyDecisions[0].trim();
  const summary = activity.Summary?.trim();
  const subject = activity.Subject?.trim();
  if (summary && summary.toLowerCase() !== subject?.toLowerCase()) return summary;
  if (activity.ActionOutcome?.trim()) return `Outcome: ${activity.ActionOutcome.trim()}`;
  return null;
}

export function EntityActivityOverview({
  scope,
  companyId,
  companyName,
  companyDomain,
  contactId,
  contactName,
  matchEmails,
  activities,
  companies,
  pipelines,
  assignableUsers = [],
  onActivityAdded,
  onActivityUpdated,
  bookMeetingRequestId = 0,
}: EntityActivityOverviewProps) {
  const router = useRouter();
  const { user } = useAuth();
  const [wizardMode, setWizardMode] = useState<"task" | "meeting" | null>(null);
  const [handledBookRequestId, setHandledBookRequestId] = useState(bookMeetingRequestId);
  if (bookMeetingRequestId > handledBookRequestId) {
    setHandledBookRequestId(bookMeetingRequestId);
    setWizardMode("meeting");
  }
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [outlookEvents, setOutlookEvents] = useState<UntrackedOutlookCalendarEvent[]>([]);
  const [outlookTruncated, setOutlookTruncated] = useState(false);
  const [savingOutlookId, setSavingOutlookId] = useState<string | null>(null);
  const [outlookNotice, setOutlookNotice] = useState<string | null>(null);
  const [completedOpen, setCompletedOpen] = useState<boolean | null>(null);

  const emailsKey = useMemo(
    () =>
      [...new Set(matchEmails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))]
        .sort()
        .join(","),
    [matchEmails],
  );

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ days: "90" });
    if (emailsKey) params.set("emails", emailsKey);
    if (companyDomain?.trim()) params.set("domain", companyDomain.trim());
    if (companyName.trim()) params.set("companyName", companyName.trim());

    fetch(`/api/m365/calendar/upcoming?${params.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          payload: {
            connected?: boolean;
            events?: UntrackedOutlookCalendarEvent[];
            truncated?: boolean;
          } | null,
        ) => {
          if (!payload?.events) return;
          setOutlookEvents(payload.events);
          setOutlookTruncated(Boolean(payload.truncated));
        },
      )
      .catch(() => {
        /* Outlook calendar is optional — never block the 360 view */
      });

    return () => controller.abort();
  }, [emailsKey, companyDomain, companyName, activities.length]);

  const buckets = useMemo(() => partitionEntityActivities(activities), [activities]);

  // Expand completed automatically when there are no open/upcoming items to inspect.
  const showCompleted =
    completedOpen ??
    (buckets.openTasks.length === 0 &&
      buckets.upcoming.length === 0 &&
      outlookEvents.length === 0 &&
      buckets.completed.length > 0);

  const activitiesHref = useMemo(() => {
    const params = new URLSearchParams();
    if (scope === "contact" && contactId) params.set("contact", contactId);
    else if (companyId) params.set("company", companyId);
    return `/activities?${params.toString()}`;
  }, [scope, contactId, companyId]);

  const wizardPreset = useMemo<Partial<CreateActivityInput>>(() => {
    const base: Partial<CreateActivityInput> = {
      Company: companyId ? { CompanyID: companyId } : null,
      Contact: contactId ? { ContactID: contactId } : null,
    };
    if (wizardMode === "task") {
      return {
        ...base,
        ActivityType: "Task",
        ActionRequired: true,
        ActionStatus: "Open",
      };
    }
    if (wizardMode === "meeting") {
      return {
        ...base,
        ActivityType: "Teams Meeting",
        Subject: `${companyName} × Standard Bio`,
        ActionStatus: "Planned",
      };
    }
    return base;
  }, [wizardMode, companyId, contactId, companyName]);

  const handleToggleComplete = useCallback(
    async (activity: Activity, completed: boolean) => {
      const nextStatus = completed ? "Completed" : "Open";
      setBusyIds((curr) => ({ ...curr, [activity.ActivityID]: true }));
      const optimistic: Activity = { ...activity, ActionStatus: nextStatus };
      onActivityUpdated?.(optimistic);
      try {
        const updated = await syncActivityUpdate(activity.ActivityID, {
          ActionStatus: nextStatus,
        });
        onActivityUpdated?.(updated);
        router.refresh();
      } catch {
        onActivityUpdated?.(activity);
      } finally {
        setBusyIds((curr) => {
          const next = { ...curr };
          delete next[activity.ActivityID];
          return next;
        });
      }
    },
    [onActivityUpdated, router],
  );

  const handleSaveOutlookEvent = useCallback(
    async (event: UntrackedOutlookCalendarEvent) => {
      setSavingOutlookId(event.id);
      setOutlookNotice(null);
      try {
        const companyIds = [companyId || event.suggestedCompanyId].filter(
          (id): id is string => Boolean(id),
        );
        const contactIds = [contactId || event.suggestedContactId].filter(
          (id): id is string => Boolean(id),
        );
        const res = await fetch("/api/calendar/links", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventId: event.id,
            iCalUId: event.iCalUId ?? undefined,
            companyIds: companyIds.length > 0 ? companyIds : undefined,
            contactIds: contactIds.length > 0 ? contactIds : undefined,
          }),
        });
        const payload = (await res.json().catch(() => null)) as {
          ok?: boolean;
          activity?: Activity;
          message?: string;
          error?: string;
        } | null;
        if (!res.ok || !payload?.activity) {
          throw new Error(payload?.message || payload?.error || "Could not link Outlook meeting.");
        }
        setOutlookEvents((curr) => curr.filter((item) => item.id !== event.id));
        onActivityAdded?.(payload.activity);
        setOutlookNotice(`Linked "${payload.activity.Subject}" to SmartCRM.`);
        router.refresh();
      } catch (err) {
        setOutlookNotice(
          err instanceof Error ? err.message : "Could not link Outlook meeting.",
        );
      } finally {
        setSavingOutlookId(null);
      }
    },
    [companyId, contactId, onActivityAdded, router],
  );

  // Shared CRM upcoming count is strictly isolated from personal unlinked Outlook events
  const sharedUpcomingCount = buckets.upcoming.length;

  return (
    <>
      <WorkspacePanel
        title="Tasks & Activities"
        id="activities"
        icon="activity"
        headerTrailing={
          <div className="flex flex-wrap items-center gap-2">
            {buckets.overdueCount > 0 ? (
              <span className="border border-thermal-red/30 bg-thermal-red/[0.08] px-2 py-0.5 text-[11px] font-semibold text-thermal-red tabular-nums">
                {buckets.overdueCount} overdue
              </span>
            ) : null}
            <span className="text-[11px] font-medium text-carbon-blue/55 tabular-nums">
              {buckets.openTasks.length} open · {sharedUpcomingCount} upcoming ·{" "}
              {buckets.completed.length} done
            </span>
            <button
              type="button"
              onClick={() => setWizardMode("task")}
              className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-carbon-blue transition-colors hover:border-upcycle-orange hover:text-upcycle-orange"
            >
              <Plus className="size-3" strokeWidth={2.2} />
              Task
            </button>
            <button
              type="button"
              onClick={() => setWizardMode("meeting")}
              className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-carbon-blue transition-colors hover:border-upcycle-orange hover:text-upcycle-orange"
            >
              <CalendarPlus className="size-3" strokeWidth={2} />
              Meeting
            </button>
            <Link
              href={activitiesHref}
              className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-upcycle-orange hover:underline"
            >
              View all
              <ArrowUpRight className="size-3" strokeWidth={2} />
            </Link>
          </div>
        }
      >
        {outlookNotice ? (
          <p className="mb-3 border border-carbon-blue/12 bg-carbon-blue/[0.03] px-3 py-1.5 text-[12px] text-carbon-blue/80">
            {outlookNotice}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Open tasks & commitments */}
          <div className="min-w-0 border border-carbon-blue/10 bg-carbon-blue/[0.012] p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
                Open Tasks &amp; Commitments ({buckets.openTasks.length})
              </h3>
            </div>

            {buckets.openTasks.length === 0 ? (
              <p className="py-2 text-[12.5px] text-carbon-blue/50">
                No open tasks for {contactName || companyName}.{" "}
                <button
                  type="button"
                  onClick={() => setWizardMode("task")}
                  className="font-semibold text-upcycle-orange hover:underline"
                >
                  Add task
                </button>
              </p>
            ) : (
              <ul className="divide-y divide-carbon-blue/8">
                {buckets.openTasks.slice(0, 5).map((activity) => {
                  const overdue = isFollowUpOverdue(activity);
                  const dueStr = activity.NextActionDate
                    ? formatDueDate(activity.NextActionDate)
                    : activity.ActivityDate
                      ? formatActivityDateTime(activity.ActivityDate)
                      : "";
                  const busy = Boolean(busyIds[activity.ActivityID]);
                  return (
                    <li key={activity.ActivityID} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={false}
                        onChange={() => void handleToggleComplete(activity, true)}
                        aria-label={`Mark ${activity.Subject || activity.ActivityType} done`}
                        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-emerald-600"
                      />
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/activities/${activity.ActivityID}`}
                          className="block truncate text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
                        >
                          {activity.Subject || activity.NextAction || activity.ActivityType}
                        </Link>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-carbon-blue/60">
                          <span>{activity.ActivityType}</span>
                          {activity.ActivityOwner?.Title ? (
                            <span>· {activity.ActivityOwner.Title}</span>
                          ) : null}
                          {activity.ActionStatus === "Waiting" ||
                          activity.ActionStatus === "In Progress" ? (
                            <span className="border border-amber-500/30 bg-amber-500/[0.08] px-1.5 py-0.2 text-[10px] font-semibold text-amber-800">
                              {activity.ActionStatus}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {dueStr ? (
                        <span
                          className={`shrink-0 text-[11.5px] tabular-nums ${
                            overdue
                              ? "font-semibold text-thermal-red"
                              : "text-carbon-blue/60"
                          }`}
                        >
                          {overdue ? "Overdue" : dueStr}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            {buckets.openTasks.length > 5 ? (
              <Link
                href={activitiesHref}
                className="mt-2 inline-block text-[11.5px] font-semibold text-upcycle-orange hover:underline"
              >
                +{buckets.openTasks.length - 5} more open →
              </Link>
            ) : null}
          </div>

          {/* Upcoming meetings & scheduled activities (shared CRM only) */}
          <div className="min-w-0 border border-carbon-blue/10 bg-carbon-blue/[0.012] p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
                Upcoming Meetings &amp; Activities ({sharedUpcomingCount})
              </h3>
            </div>

            {sharedUpcomingCount === 0 ? (
              <p className="py-2 text-[12.5px] text-carbon-blue/50">
                No upcoming shared meetings or scheduled activities.{" "}
                <button
                  type="button"
                  onClick={() => setWizardMode("meeting")}
                  className="font-semibold text-upcycle-orange hover:underline"
                >
                  Schedule meeting
                </button>
              </p>
            ) : (
              <ul className="divide-y divide-carbon-blue/8">
                {buckets.upcoming.slice(0, 5).map((activity) => (
                  <li
                    key={activity.ActivityID}
                    className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0"
                  >
                    <ActivityTypeIcon type={activity.ActivityType} size="sm" />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/activities/${activity.ActivityID}`}
                        className="block truncate text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
                      >
                        {activity.Subject || activity.ActivityType}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-carbon-blue/60">
                        <span className="tabular-nums font-medium text-carbon-blue/75">
                          {formatActivityDateTime(
                            activity.ActivityDate,
                            activity.ActivityEndDate,
                          )}
                        </span>
                        <span>· {activity.ActivityType}</span>
                        {activity.Stakeholders && activity.Stakeholders.length > 0 ? (
                          <span>
                            · {activity.Stakeholders.length}{" "}
                            {activity.Stakeholders.length === 1 ? "attendee" : "attendees"}
                          </span>
                        ) : null}
                        {activity.ExplicitCompanyIds && activity.ExplicitCompanyIds.length > 1 ? (
                          <span>· {activity.ExplicitCompanyIds.length} companies</span>
                        ) : null}
                      </div>
                    </div>
                    {activity.TeamsJoinUrl ? (
                      <a
                        href={activity.TeamsJoinUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 border border-carbon-blue/15 bg-white px-2 py-1 text-[11px] font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
                      >
                        <Video className="size-3" strokeWidth={2} />
                        Join
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {/* Personal unlinked Outlook suggestions — visually isolated from shared CRM items */}
            {outlookEvents.length > 0 ? (
              <div className="mt-3 border-t border-dashed border-upcycle-orange/30 pt-2.5">
                <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-upcycle-orange/90">
                  Only visible to you (from your Outlook) — Link to share in SmartCRM
                </p>
                {outlookTruncated ? (
                  <p className="mb-1.5 text-[10.5px] text-carbon-blue/55">
                    Showing first 500 calendar events in range.
                  </p>
                ) : null}
                <ul className="divide-y divide-carbon-blue/8">
                  {outlookEvents.slice(0, 4).map((event) => (
                    <li
                      key={`outlook-${event.id}`}
                      className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0"
                    >
                      <ActivityTypeIcon
                        type={event.isTeams ? "Teams Meeting" : "Meeting"}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-carbon-blue">
                            {event.subject}
                          </span>
                          <span className="shrink-0 border border-dashed border-upcycle-orange/45 bg-upcycle-orange/[0.06] px-1.5 py-0.2 text-[10px] font-semibold text-upcycle-orange">
                            Private to you
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-carbon-blue/60 tabular-nums">
                          {formatActivityDateTime(
                            event.startDate,
                            event.endDate ?? undefined,
                          )}
                          {event.attendees.length > 0
                            ? ` · ${event.attendees.length} ${event.attendees.length === 1 ? "attendee" : "attendees"}`
                            : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={savingOutlookId === event.id}
                        onClick={() => void handleSaveOutlookEvent(event)}
                        className="inline-flex shrink-0 items-center gap-1 border border-upcycle-orange/35 bg-upcycle-orange px-2 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-upcycle-orange/90 disabled:opacity-50"
                      >
                        <Download className="size-3" strokeWidth={2} />
                        {savingOutlookId === event.id ? "Linking…" : "Link to SmartCRM"}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>

        {/* Completed history strip */}
        {buckets.completed.length > 0 ? (
          <div className="mt-3 border-t border-carbon-blue/10 pt-2.5">
            <button
              type="button"
              onClick={() => setCompletedOpen(!showCompleted)}
              className="flex w-full items-center justify-between text-left text-[11.5px] font-semibold uppercase tracking-[0.1em] text-carbon-blue/60 hover:text-carbon-blue"
            >
              <span className="inline-flex items-center gap-1.5">
                {showCompleted ? (
                  <ChevronDown className="size-3.5" strokeWidth={2} />
                ) : (
                  <ChevronRight className="size-3.5" strokeWidth={2} />
                )}
                <CheckCircle2 className="size-3.5 text-emerald-600" strokeWidth={2} />
                Completed activities ({buckets.completed.length})
              </span>
              <span className="text-[11px] font-normal normal-case tracking-normal text-carbon-blue/50">
                Latest {Math.min(5, buckets.completed.length)}
              </span>
            </button>

            {showCompleted ? (
              <ul className="mt-2 divide-y divide-carbon-blue/8">
                {buckets.completed.slice(0, 5).map((activity) => {
                  const outcome = completedOutcomeLine(activity);
                  return (
                    <li
                      key={activity.ActivityID}
                      className="flex items-start justify-between gap-3 py-1.5 text-[12.5px]"
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        <ActivityTypeIcon type={activity.ActivityType} size="sm" />
                        <div className="min-w-0">
                          <Link
                            href={`/activities/${activity.ActivityID}`}
                            className="block truncate font-medium text-carbon-blue/85 hover:text-upcycle-orange"
                          >
                            {activity.Subject || activity.ActivityType}
                          </Link>
                          {outcome ? (
                            <p className="line-clamp-1 text-[11.5px] text-carbon-blue/55">
                              {outcome}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-[11.5px] text-carbon-blue/50 tabular-nums">
                        {formatActivityDateTime(
                          activity.ActivityDate,
                          activity.ActivityEndDate,
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}
      </WorkspacePanel>

      <ActivityCreateWizard
        key={`${scope}-${companyId}-${contactId ?? ""}-${wizardMode ?? "closed"}`}
        open={wizardMode !== null}
        onClose={() => setWizardMode(null)}
        onCreated={(created) => {
          setWizardMode(null);
          if (created) onActivityAdded?.(created);
          router.refresh();
        }}
        companies={companies}
        pipelines={pipelines}
        preset={wizardPreset}
        defaultOwner={user}
        assignableUsers={assignableUsers}
      />
    </>
  );
}
