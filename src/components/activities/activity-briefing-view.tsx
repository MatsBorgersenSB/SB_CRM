"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, Pencil, RefreshCw, Trash2, Unlink, Video } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Activity } from "@/types/activity";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Company, SharePointPerson } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { SmartDocLibraryRecord } from "@/types/smartdoc-library";
import type { StandardBioUserRecord } from "@/types/user-access";
import type { ActivityRecommendedActionType } from "@/types/activity-action-recommendations";
import { ActivityAboutLinks } from "@/components/activities/activity-about-links";
import { ActivityActionRecommendationsPanel } from "@/components/activities/activity-action-recommendations";
import { ActivityWorkspaceContextSidebar } from "@/components/activities/activity-workspace-context-sidebar";
import { ActivityWorkspaceRecord } from "@/components/activities/activity-workspace-record";
import { TaskAssigneeSelect } from "@/components/activities/task-assignee-select";
import { TaskShareControl } from "@/components/activities/task-share-control";
import { ColleagueDirectedNote } from "@/components/collaboration/colleague-directed-note";
import { WorkspaceIntelContextLayout } from "@/components/ui/workspace-intel-context-layout";
import { useAuth } from "@/context/auth-context";
import {
  buildActivityActionRecommendations,
  buildActivityActionRecommendationsForType,
} from "@/lib/activity-action-recommendations";
import { buildActivityActionContext } from "@/lib/activity-action-context";
import {
  briefingHasSupportContent,
  buildActivityBriefing,
  type ActivityBriefing,
} from "@/lib/activity-briefing";
import {
  EDITORIAL_GAP_BLOCK,
  EDITORIAL_HERO,
  EDITORIAL_LABEL,
  EDITORIAL_META,
} from "@/lib/editorial-design-system";
import { mergeStandardBioUserOptions } from "@/lib/standard-bio-users";
import { syncActivityUpdate } from "@/lib/sync-activity";
import {
  WORKSPACE_INTEL_METRICS_GRID,
  WORKSPACE_PANEL_SURFACE,
  WORKSPACE_SURFACE,
} from "@/lib/workspace-design-system";

const BUSINESS_STATE_STYLES = {
  overdue: "text-thermal-red/90",
  due_today: "text-upcycle-orange/90",
  waiting: "text-upcycle-orange/80",
  in_progress: "text-carbon-blue/70",
  requires_attention: "text-upcycle-orange/90",
  on_track: "text-carbon-blue/55",
  completed: "text-carbon-blue/65",
  cancelled: "text-carbon-blue/60",
} as const;

export function ActivityBriefingView({
  activity: activityProp,
  companies,
  pipelines,
  allActivities,
  smartDocsLibrary,
  commercialPackages,
  assignableUsers = [],
  onEdit,
}: {
  activity: Activity;
  companies: Company[];
  pipelines: PipelineRow[];
  allActivities: Activity[];
  smartDocsLibrary: SmartDocLibraryRecord[];
  commercialPackages: CommercialPackage[];
  assignableUsers?: StandardBioUserRecord[];
  onEdit?: () => void;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const [activity, setActivity] = useState(activityProp);
  const [prevActivityProp, setPrevActivityProp] = useState(activityProp);
  if (prevActivityProp !== activityProp) {
    setPrevActivityProp(activityProp);
    setActivity(activityProp);
  }

  const [calendarRefreshNotice, setCalendarRefreshNotice] = useState<string | null>(null);
  const [calendarBusy, setCalendarBusy] = useState(false);

  const isCalendarLinked = Boolean(
    activity.CalendarBinding?.isLinked || activity.OutlookICalUid || activity.TeamsEventId,
  );

  // Only refresh ALREADY-LINKED activities via throttled ETag endpoint (never fuzzy-link unlinked ones)
  useEffect(() => {
    const alreadyLinked = Boolean(
      activityProp.CalendarBinding?.isLinked ||
        activityProp.OutlookICalUid ||
        activityProp.TeamsEventId,
    );
    if (!alreadyLinked) return;
    let cancelled = false;
    void fetch(
      `/api/calendar/links/${encodeURIComponent(activityProp.ActivityID)}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: false }),
      },
    )
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as {
          refreshed?: boolean;
          changedFields?: string[];
          activity?: Activity;
        };
      })
      .then((payload) => {
        if (cancelled || !payload?.refreshed || !payload.activity) return;
        setActivity(payload.activity);
        if (payload.changedFields && payload.changedFields.length > 0) {
          setCalendarRefreshNotice(
            `Updated from Outlook (${payload.changedFields.join(", ")}).`,
          );
        }
        router.refresh();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [
    activityProp.ActivityID,
    activityProp.CalendarBinding?.isLinked,
    activityProp.OutlookICalUid,
    activityProp.TeamsEventId,
    router,
  ]);

  const handleManualRefreshFromOutlook = useCallback(async () => {
    setCalendarBusy(true);
    setCalendarRefreshNotice(null);
    try {
      const res = await fetch(
        `/api/calendar/links/${encodeURIComponent(activity.ActivityID)}/refresh`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: true }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        refreshed?: boolean;
        changedFields?: string[];
        errorMessage?: string;
        activity?: Activity;
      } | null;
      if (data?.activity) setActivity(data.activity);
      if (!res.ok || data?.errorMessage) {
        setCalendarRefreshNotice(data?.errorMessage || "Could not refresh from Outlook.");
      } else if (data?.changedFields && data.changedFields.length > 0) {
        setCalendarRefreshNotice(
          `Updated from Outlook (${data.changedFields.join(", ")}).`,
        );
        router.refresh();
      } else {
        setCalendarRefreshNotice("Up to date with Outlook.");
      }
    } finally {
      setCalendarBusy(false);
    }
  }, [activity.ActivityID, router]);

  const handleUnlinkFromOutlook = useCallback(async () => {
    setCalendarBusy(true);
    setCalendarRefreshNotice(null);
    try {
      const res = await fetch(
        `/api/calendar/links/${encodeURIComponent(activity.ActivityID)}`,
        { method: "DELETE" },
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        activity?: Activity;
        message?: string;
      } | null;
      if (res.ok && data?.activity) {
        setActivity(data.activity);
        setCalendarRefreshNotice("Unlinked from SmartCRM (Outlook meeting kept intact).");
        router.refresh();
      } else {
        setCalendarRefreshNotice(data?.message || "Could not unlink from Outlook.");
      }
    } finally {
      setCalendarBusy(false);
    }
  }, [activity.ActivityID, router]);

  const handleRetryOutlookCreate = useCallback(async () => {
    setCalendarBusy(true);
    setCalendarRefreshNotice(null);
    try {
      const res = await fetch(
        `/api/activities/${encodeURIComponent(activity.ActivityID)}/schedule-teams`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: activity.Subject,
            body: activity.ActivityDescription,
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        activity?: Activity;
        error?: string;
      } | null;
      if (data?.activity) setActivity(data.activity);
      if (res.ok && data?.ok) {
        setCalendarRefreshNotice("Created Outlook calendar invite and linked to SmartCRM.");
        router.refresh();
      } else {
        setCalendarRefreshNotice(data?.error || "Could not create Outlook calendar invite.");
      }
    } finally {
      setCalendarBusy(false);
    }
  }, [activity.ActivityDescription, activity.ActivityID, activity.Subject, router]);

  const assigneeOptions = useMemo(
    () =>
      mergeStandardBioUserOptions(assignableUsers, [
        { Id: user.id, Title: user.displayName },
      ]),
    [assignableUsers, user.id, user.displayName],
  );

  const currentUserPerson = useMemo(
    () => ({ Id: user.id, Title: user.displayName }),
    [user.id, user.displayName],
  );

  const handleAssigneeChange = useCallback(
    async (assignee: SharePointPerson) => {
      const sharedWith = (activity.SharedWith ?? []).filter(
        (person) => person.Id !== assignee.Id,
      );
      const updated = await syncActivityUpdate(activity.ActivityID, {
        ActivityOwner: assignee,
        SharedWith: sharedWith,
      });
      setActivity(updated);
      router.refresh();
    },
    [activity.ActivityID, activity.SharedWith, router],
  );

  const handleSharedWithChange = useCallback(
    async (sharedWith: SharePointPerson[]) => {
      const updated = await syncActivityUpdate(activity.ActivityID, {
        SharedWith: sharedWith,
      });
      setActivity(updated);
      router.refresh();
    },
    [activity.ActivityID, router],
  );

  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleDelete = useCallback(async () => {
    const label = activity.Subject?.trim() || activity.ActivityID;
    if (
      !window.confirm(
        `Delete "${label}"? This removes the activity permanently and cannot be undone.`,
      )
    ) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(
        `/api/activities/${encodeURIComponent(activity.ActivityID)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Could not delete this activity.");
      }
      router.push("/activities");
      router.refresh();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Could not delete this activity.");
      setDeleting(false);
    }
  }, [activity.ActivityID, activity.Subject, router]);

  const [togglingDone, setTogglingDone] = useState(false);
  const isDone = activity.ActionStatus === "Completed";

  const handleToggleDone = useCallback(async () => {
    setTogglingDone(true);
    try {
      const updated = await syncActivityUpdate(activity.ActivityID, {
        ActionStatus: isDone ? "Open" : "Completed",
      });
      setActivity(updated);
      router.refresh();
    } finally {
      setTogglingDone(false);
    }
  }, [activity.ActivityID, isDone, router]);

  const briefing = buildActivityBriefing(activity, pipelines, companies, allActivities);
  const hasRecord = briefingHasSupportContent(briefing.support);
  const isTask = activity.ActivityType === "Task";

  return (
    <div className={`${WORKSPACE_SURFACE} ${EDITORIAL_GAP_BLOCK}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Link
          href="/activities"
          className="text-[12px] font-medium text-carbon-blue/65 transition-colors hover:text-upcycle-orange"
        >
          ← Activities
        </Link>
        <div className="flex items-center gap-3">
          {activity.TeamsJoinUrl ? (
            <a
              href={activity.TeamsJoinUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-upcycle-orange hover:underline"
            >
              <Video className="size-3" strokeWidth={2} />
              Join Teams
            </a>
          ) : null}
          {onEdit ? (
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-carbon-blue/65 transition-colors hover:text-carbon-blue"
            >
              <Pencil className="size-3" strokeWidth={2} />
              Edit
            </button>
          ) : null}
          {activity.ActionStatus !== "Cancelled" ? (
            <button
              type="button"
              onClick={() => void handleToggleDone()}
              disabled={togglingDone}
              className={`inline-flex items-center gap-1 text-[12px] font-medium transition-colors disabled:opacity-50 ${
                isDone
                  ? "text-emerald-700 hover:text-carbon-blue"
                  : "text-carbon-blue/65 hover:text-emerald-700"
              }`}
            >
              <Check className="size-3" strokeWidth={2} />
              {isDone ? "Done · Reopen" : "Mark done"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={deleting}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-carbon-blue/65 transition-colors hover:text-red-600 disabled:opacity-50"
          >
            <Trash2 className="size-3" strokeWidth={2} />
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
        {deleteError ? (
          <p role="alert" className="basis-full text-[12px] text-red-600">
            {deleteError}
          </p>
        ) : null}
      </div>

      {/* Meeting Schedule & Invitees — Outlook calendar boundary */}
      {isCalendarLinked || activity.CalendarSyncState === "outlook_create_failed" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3.5 py-2.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
              Meeting Schedule &amp; Invitees
            </span>
            {activity.CalendarSyncState === "cancelled_in_outlook" ? (
              <span className="border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900">
                Cancelled in Outlook
              </span>
            ) : activity.CalendarSyncState === "removed_from_outlook" ? (
              <span className="border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900">
                Removed from Outlook
              </span>
            ) : activity.CalendarSyncState === "outlook_create_failed" ? (
              <span className="border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-900">
                Outlook invite not sent
              </span>
            ) : (
              <span className="border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-800">
                Synced from Outlook
              </span>
            )}
            {calendarRefreshNotice ? (
              <span className="text-[11.5px] text-carbon-blue/70">{calendarRefreshNotice}</span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {activity.CalendarSyncState === "outlook_create_failed" ? (
              <button
                type="button"
                disabled={calendarBusy}
                onClick={() => void handleRetryOutlookCreate()}
                className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-upcycle-orange hover:underline disabled:opacity-50"
              >
                <RefreshCw className={`size-3 ${calendarBusy ? "animate-spin" : ""}`} />
                Retry Outlook invite
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={calendarBusy}
                  onClick={() => void handleManualRefreshFromOutlook()}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-carbon-blue/70 hover:text-carbon-blue disabled:opacity-50"
                >
                  <RefreshCw className={`size-3 ${calendarBusy ? "animate-spin" : ""}`} />
                  Refresh from Outlook
                </button>
                {activity.CalendarBinding?.webLink || activity.TeamsWebLink ? (
                  <a
                    href={activity.CalendarBinding?.webLink || activity.TeamsWebLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-carbon-blue/70 hover:text-upcycle-orange"
                  >
                    <ExternalLink className="size-3" />
                    Open in Outlook to edit
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={calendarBusy}
                  onClick={() => void handleUnlinkFromOutlook()}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-carbon-blue/55 hover:text-red-600 disabled:opacity-50"
                >
                  <Unlink className="size-3" />
                  Unlink from SmartCRM (keeps Outlook meeting)
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}

      {/* About this meeting — always-visible CRM links (Contact / Company / Opp / Project) */}
      <ActivityAboutLinks
        activity={activity}
        companies={companies}
        pipelines={pipelines}
        onUpdated={setActivity}
      />

      {assigneeOptions.length > 0 ? (
        <div className="flex flex-col gap-3 border border-carbon-blue/10 bg-carbon-blue/[0.02] px-4 py-3">
          <ColleagueDirectedNote
            kind="activity"
            entityId={activity.ActivityID}
            subject={activity.Subject || "Activity"}
            options={assigneeOptions}
          />
          <div className="flex flex-wrap items-center gap-2">
            <TaskAssigneeSelect
              value={activity.ActivityOwner}
              onChange={(next) => void handleAssigneeChange(next)}
              options={assigneeOptions}
              label="Give to"
              compact
            />
            {isTask ? (
              <TaskShareControl
                activity={activity}
                options={assigneeOptions}
                currentUser={currentUserPerson}
                onSharedWithChange={handleSharedWithChange}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {activity.SlotProposal ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-carbon-blue/12 bg-carbon-blue/[0.02] px-4 py-2.5 text-xs text-carbon-blue">
          <div>
            <span className="font-semibold uppercase tracking-wider text-upcycle-orange">
              {activity.SlotProposal.status === "confirmed"
                ? "Slot Confirmed"
                : activity.SlotProposal.status === "alternative_requested"
                  ? "Client Requested Alternative Times"
                  : "Awaiting Client Slot Selection"}
            </span>
            <span className="ml-2 text-carbon-blue/75">
              {activity.SlotProposal.slots.length} proposed option
              {activity.SlotProposal.slots.length === 1 ? "" : "s"}
              {activity.SlotProposal.holdOnCalendar ? " · Held tentatively in Outlook" : ""}
            </span>
            {activity.SlotProposal.alternativeNote ? (
              <p className="mt-1 text-carbon-blue/80">
                Note: “{activity.SlotProposal.alternativeNote}”
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            <a
              href={`/meet/${encodeURIComponent(activity.SlotProposal.token)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-upcycle-orange hover:underline"
            >
              Open client slot picker →
            </a>
            {activity.SlotProposal.draftWebLink ? (
              <a
                href={activity.SlotProposal.draftWebLink}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-carbon-blue/70 hover:text-carbon-blue hover:underline"
              >
                Open Outlook draft
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      <ActivityWorkspace
        activity={activity}
        briefing={briefing}
        companies={companies}
        pipelines={pipelines}
        allActivities={allActivities}
        smartDocsLibrary={smartDocsLibrary}
        commercialPackages={commercialPackages}
        hasRecord={hasRecord}
      />
    </div>
  );
}

function ActivityWorkspace({
  activity,
  briefing,
  companies,
  pipelines,
  allActivities,
  smartDocsLibrary,
  commercialPackages,
  hasRecord,
}: {
  activity: Activity;
  briefing: ActivityBriefing;
  companies: Company[];
  pipelines: PipelineRow[];
  allActivities: Activity[];
  smartDocsLibrary: SmartDocLibraryRecord[];
  commercialPackages: CommercialPackage[];
  hasRecord: boolean;
}) {
  const [selectedActionType, setSelectedActionType] =
    useState<ActivityRecommendedActionType | null>(null);

  const recommendations = useMemo(() => {
    if (selectedActionType) {
      return buildActivityActionRecommendationsForType(
        activity,
        briefing,
        companies,
        pipelines,
        selectedActionType,
      );
    }
    return buildActivityActionRecommendations(activity, briefing, companies, pipelines);
  }, [activity, briefing, companies, pipelines, selectedActionType]);

  const actionContext = useMemo(
    () =>
      buildActivityActionContext({
        activity,
        briefing,
        recommendations,
        companies,
        pipelines,
        allActivities,
        smartDocsLibrary,
        commercialPackages,
      }),
    [
      activity,
      briefing,
      recommendations,
      companies,
      pipelines,
      allActivities,
      smartDocsLibrary,
      commercialPackages,
    ],
  );

  const relatedActivities = allActivities.filter((item) =>
    briefing.support.relatedActivityIds.includes(item.ActivityID),
  );

  const showActions = activity.ActionStatus !== "Cancelled";

  return (
    <WorkspaceIntelContextLayout
      header={
        <header className="border-b border-carbon-blue/8 pb-6">
          <p className={EDITORIAL_META}>
            <span className="font-medium text-carbon-blue/55">{briefing.documentLabel}</span>
            <span className="mx-1.5 text-carbon-blue/20">·</span>
            {briefing.activityType}
            <span className="mx-1.5 text-carbon-blue/20">·</span>
            {briefing.occurredAt}
            <span className="mx-1.5 text-carbon-blue/20">·</span>
            <span className={BUSINESS_STATE_STYLES[briefing.businessState]}>
              {briefing.businessStateLabel}
            </span>
            {briefing.timingLabel ? (
              <>
                <span className="mx-1.5 text-carbon-blue/20">·</span>
                {briefing.timingLabel}
              </>
            ) : null}
            <span className="mx-1.5 text-carbon-blue/20">·</span>
            <span className="font-mono">{briefing.activityId}</span>
          </p>

          <h1 className={`mt-3 ${EDITORIAL_HERO}`}>{briefing.name}</h1>

          <p className={`mt-2 ${EDITORIAL_META}`}>
            <span className="text-carbon-blue/60">Regarding </span>
            <ContextLinks briefing={briefing} />
          </p>
          {activity.ActivityType === "Task" && (activity.SharedWith?.length ?? 0) > 0 ? (
            <p className={`mt-2 ${EDITORIAL_META}`}>
              <span className="text-carbon-blue/60">Shared with </span>
              {activity.SharedWith!.map((person) => person.Title).join(", ")}
            </p>
          ) : null}
        </header>
      }
      intelligence={
        <IntelligencePanel
          briefing={briefing}
          expectedOutcome={recommendations.primary.expectedOutcome}
          showOutcome={showActions}
        />
      }
      actions={
        showActions ? (
          <ActivityActionRecommendationsPanel
            activity={activity}
            briefing={briefing}
            companies={companies}
            pipelines={pipelines}
            selectedType={selectedActionType}
            onSelectedTypeChange={setSelectedActionType}
          />
        ) : null
      }
      context={<ActivityWorkspaceContextSidebar context={actionContext} />}
      footer={
        <ActivityWorkspaceRecord
          activity={activity}
          briefing={briefing}
          relatedActivities={relatedActivities}
          hasRecord={hasRecord}
        />
      }
    />
  );
}

function IntelligencePanel({
  briefing,
  expectedOutcome,
  showOutcome,
}: {
  briefing: ActivityBriefing;
  expectedOutcome: string;
  showOutcome: boolean;
}) {
  return (
    <section className={WORKSPACE_PANEL_SURFACE}>
      <div
        className={`rounded-md border px-4 py-4 xl:px-5 xl:py-5 ${
          briefing.requiresAttention
            ? "border-upcycle-orange/25 bg-upcycle-orange/[0.04]"
            : "border-carbon-blue/10 bg-carbon-blue/[0.02]"
        }`}
      >
        <p className={EDITORIAL_LABEL}>Next best action</p>
        <p className="mt-2 text-[18px] font-semibold leading-snug text-carbon-blue xl:text-[19px]">
          {briefing.nextStep}
          {briefing.nextStepDue ? (
            <span className="ml-2 text-[15px] font-normal text-carbon-blue/50">
              · Due {briefing.nextStepDue}
            </span>
          ) : null}
        </p>
      </div>

      <div className={`mt-5 ${WORKSPACE_INTEL_METRICS_GRID}`}>
        <IntelCell label="Why it matters" value={briefing.whyItMatters} />
        <IntelCell label="Blocking progress" value={briefing.blockingProgress} />
        {showOutcome ? <IntelCell label="Expected outcome" value={expectedOutcome} /> : null}
      </div>
    </section>
  );
}

function IntelCell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className={EDITORIAL_LABEL}>{label}</p>
      <p className={`mt-1.5 text-[14px] leading-[1.55] text-carbon-blue/85`}>{value}</p>
    </div>
  );
}

function ContextLinks({ briefing }: { briefing: ActivityBriefing }) {
  const { context } = briefing;
  const items: ReactNode[] = [];

  if (context.companyName && context.companyHref) {
    items.push(
      <Link key="company" href={context.companyHref} className="hover:text-upcycle-orange">
        {context.companyName}
      </Link>,
    );
  } else if (context.companyName) {
    items.push(<span key="company">{context.companyName}</span>);
  }

  if (context.contactName && context.contactHref) {
    items.push(
      <Link key="contact" href={context.contactHref} className="hover:text-upcycle-orange">
        {context.contactName}
      </Link>,
    );
  } else if (context.contactName) {
    items.push(<span key="contact">{context.contactName}</span>);
  }

  if (context.dealName && context.dealHref) {
    items.push(
      <Link key="deal" href={context.dealHref} className="hover:text-upcycle-orange">
        {context.dealName}
      </Link>,
    );
  } else if (context.dealName) {
    items.push(<span key="deal">{context.dealName}</span>);
  }

  if (context.projectName && context.projectHref) {
    items.push(
      <Link key="project" href={context.projectHref} className="hover:text-upcycle-orange">
        {context.projectName}
      </Link>,
    );
  } else if (context.projectName) {
    items.push(<span key="project">{context.projectName}</span>);
  }

  if (items.length === 0) {
    return <span>this engagement</span>;
  }

  return (
    <>
      {items.map((item, index) => (
        <span key={index}>
          {index > 0 ? <span className="mx-1 text-carbon-blue/25">·</span> : null}
          {item}
        </span>
      ))}
    </>
  );
}
