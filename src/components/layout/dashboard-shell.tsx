"use client";

import { WorkspaceLoading } from "@/components/ui/workspace-feedback";

import { Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { RoleSwitcher } from "@/components/auth/role-switcher";
import { MyAttentionPanel } from "@/components/attention/my-attention-panel";
import { MyWorkPanel } from "@/components/attention/my-work-panel";
import { PortfolioRecommendationsPanel } from "@/components/attention/portfolio-recommendations-panel";
import { buildMyWorkQueue } from "@/lib/my-work-queue";
import { WorkspaceChrome } from "@/components/layout/workspace-chrome";
import { WorkspaceHeader } from "@/components/ui/workspace-header";
import { WorkspaceMain, WorkspaceStack } from "@/components/ui/workspace-main";
import { IntelligenceLead } from "@/components/ui/intelligence-lead";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import { useAuth } from "@/context/auth-context";
import { buildRelationshipCommandCenter } from "@/lib/relationship-intelligence";
import { buildAttentionQueue, topAttentionHeadline } from "@/lib/smart-attention-engine";
import {
  flattenAttentionQueue,
  groupAttentionBySeverity,
  type AttentionItem,
  type AttentionQueue,
} from "@/types/attention-item";
import {
  attentionImpact,
  attentionSortLine,
  attentionStatusLabel,
  attentionSummaryLine,
  attentionWho,
  isCommitmentItem,
  isQuietRelationship,
  sentenceCaseAction,
  countUpcomingTasks,
  dedupeQueueByCompany,
} from "@/lib/attention-focus";
import {
  hydrateAttentionSetAside,
  listDismissedAttentionIds,
  subscribeDismissedAttention,
} from "@/lib/attention-dismiss-store";
import { filterActivitiesToLiveEntities } from "@/lib/activity-utils";
import {
  filterCompaniesForUser,
  filterPipelinesForUser,
} from "@/lib/permissions";
import { ActivityCreateWizard } from "@/components/activities/activity-create-wizard";
import { useSmartAssistActionHost } from "@/components/smartassist/smartassist-action-host";
import {
  attentionMeetingSuggestion,
  buildSuggestedActivities,
} from "@/lib/activity-workspace";
import { isDraftEmailAction } from "@/lib/smartassist-email-engine";
import { company360Href } from "@/types/company-360";
import type { Activity, CreateActivityInput } from "@/types/activity";
import type { Company } from "@/types/company";
import type { CommercialPackage } from "@/types/commercial-package";
import type { PipelineRow } from "@/types/pipeline";
import type { CompanyCorrespondenceEvidence } from "@/lib/company-correspondence";
import type { SmartDocLibraryRecord } from "@/types/smartdoc-library";
import type { TenderListItem } from "@/lib/tenders/types";
import type { MailFilingGapSignal } from "@/lib/mail-filing-gaps";
import {
  mergeInboundMailIntoCorrespondence,
  type InboundMailAttentionSignal,
} from "@/lib/inbound-mail-attention";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { SmartAssistCopilotHost } from "@/components/smartassist/smart-assist-copilot-host";

type DashboardShellProps = {
  companies: Company[];
  pipelines: PipelineRow[];
  activities: Activity[];
  commercialPackages: CommercialPackage[];
  correspondenceByCompanyId?: Record<string, CompanyCorrespondenceEvidence>;
  smartDocs?: SmartDocLibraryRecord[];
  tenders?: TenderListItem[];
  inboundMail?: InboundMailAttentionSignal[];
  mailFilingGaps?: MailFilingGapSignal[];
  loadFailures?: string[];
};

function omitDismissed(queue: AttentionQueue, ids: Set<string>): AttentionQueue {
  if (ids.size === 0) return queue;
  const drop = (items: AttentionItem[]) => items.filter((item) => !ids.has(item.id));
  return groupAttentionBySeverity([
    ...drop(queue.urgent),
    ...drop(queue.needs_attention),
    ...drop(queue.waiting),
    ...drop(queue.healthy),
    ...drop(queue.completed),
  ]);
}

function todayHeadline(queue: AttentionQueue, failures: string[]): string {
  const base = topAttentionHeadline(queue);
  const healthy =
    base.startsWith("Nothing needs attention") ||
    base.startsWith("Your portfolio is on track");
  if (failures.length > 0 && (healthy || failures.includes("what needs attention"))) {
    return `Could not load ${failures.join(", ")}. Try again before treating this day as empty.`;
  }
  if (failures.length > 0) {
    return `${base} Could not load ${failures.join(", ")}.`;
  }
  return base;
}

export function DashboardShell(props: DashboardShellProps) {
  return (
    <Suspense fallback={<WorkspaceLoading label="Preparing your day" />}>
      <DashboardShellContent {...props} />
    </Suspense>
  );
}

function DashboardShellContent({
  companies,
  pipelines,
  activities,
  commercialPackages,
  correspondenceByCompanyId,
  smartDocs,
  tenders,
  inboundMail,
  mailFilingGaps,
  loadFailures = [],
}: DashboardShellProps) {
  const router = useRouter();
  const [activityPreset, setActivityPreset] = useState<Partial<CreateActivityInput> | null>(null);
  const [callPlan, setCallPlan] = useState<{
    personName?: string;
    companyName?: string;
    assignmentNote?: string;
  } | null>(null);
  const searchParams = useSearchParams();
  const ownerFilter = searchParams.get("owner") ?? undefined;
  const { user } = useAuth();
  const assist = useSmartAssistActionHost({
    ownerName: user.displayName,
    onOpenActivityWizard: (preset) => setActivityPreset(preset),
  });
  const doVerb = useCallback(
    (item: AttentionItem) => {
      if (isDraftEmailAction(item)) {
        assist.openEmailAssistant(item);
        return;
      }
      if (isCommitmentItem(item)) {
        router.push(item.href || "/activities");
        return;
      }
      const verb = item.suggestedAiAction.toLowerCase();
      if (verb.includes("contact") && item.companyId) {
        router.push(`${company360Href(item.companyId)}#contacts`);
        return;
      }
      const [suggestion] = buildSuggestedActivities([item], {
        companyId: item.companyId,
        companyName: item.companyName,
        contactId: item.objectType === "Contact" ? item.sourceObjectId : undefined,
        contactName: item.objectType === "Contact" ? item.sourceObjectName : undefined,
      });
      if (suggestion) {
        setCallPlan(
          suggestion.assistantKind === "call"
            ? {
                personName: item.objectType === "Contact" ? item.sourceObjectName : undefined,
                companyName: item.companyName,
                assignmentNote: item.ownerLabel
                  ? undefined
                  : `This call will be assigned to ${user.displayName}.`,
              }
            : null,
        );
        assist.executeSuggestion(suggestion);
        return;
      }
      router.push(item.issueHref || item.href || "/");
    },
    [assist, router, user.displayName],
  );
  const scheduleMeeting = useCallback(
    (item: AttentionItem) => {
      assist.executeSuggestion(attentionMeetingSuggestion(item));
    },
    [assist],
  );

  const scopedCompanies = useMemo(
    () => filterCompaniesForUser(companies, user),
    [companies, user],
  );

  const scopedPipelines = useMemo(
    () => filterPipelinesForUser(pipelines, user, companies),
    [pipelines, user, companies],
  );

  const correspondenceMap = useMemo(() => {
    const base = correspondenceByCompanyId
      ? new Map(Object.entries(correspondenceByCompanyId))
      : undefined;
    if (!inboundMail?.length) return base;
    return mergeInboundMailIntoCorrespondence(base, inboundMail);
  }, [correspondenceByCompanyId, inboundMail]);

  const scopedActivities = useMemo(() => {
    if (user.role !== "client_lead" || !user.companyId) return activities;

    const company = companies.find((c) => c.CompanyID === user.companyId);
    if (!company) return activities;

    const contactIds = new Set((company.contacts ?? []).map((c) => c.ContactID));
    const contactNames = new Set(
      (company.contacts ?? []).map((c) => `${c.FirstName} ${c.LastName}`.trim()),
    );

    return activities.filter((a) => {
      if (a.Company?.Title === company.Title) return true;
      if (a.Contact?.Title && contactIds.has(a.Contact.Title)) return true;
      if (a.Contact?.Title && contactNames.has(a.Contact.Title)) return true;
      if (a.Deal?.Title && company.pipelineIds.includes(a.Deal.Title)) return true;
      return false;
    });
  }, [activities, companies, user]);

  const data = useMemo(() => {
    try {
      return buildRelationshipCommandCenter(
        scopedCompanies,
        scopedPipelines,
        scopedActivities,
        { correspondence: correspondenceMap },
      );
    } catch (error) {
      console.error("[today] command center failed", error);
      return {
        kpis: {
          pipelineValue: "—",
          openFollowUps: 0,
          overdueFollowUps: 0,
          activeDeals: 0,
          totalCompanies: scopedCompanies.length,
          totalContacts: 0,
        },
        focusItems: [],
        recentActivities: [] as Activity[],
        relationshipsNeedingAttention: [],
        companySummaries: [],
        nextBestActions: [],
      };
    }
  }, [scopedActivities, scopedCompanies, scopedPipelines, correspondenceMap]);

  const attentionResult = useMemo(() => {
    try {
      const built = buildAttentionQueue({
        companies: scopedCompanies,
        pipelines: scopedPipelines,
        activities: scopedActivities,
        commercialPackages,
        correspondenceByCompanyId: correspondenceMap,
        smartDocs,
        tenders,
        inboundMail,
        mailFilingGaps,
      });
      return {
        queue: built,
        failed: false,
        documentFailed: built.documentFailed,
      };
    } catch (error) {
      console.error("[today] attention queue failed", error);
      return { queue: groupAttentionBySeverity([]), failed: true, documentFailed: false };
    }
  }, [
    scopedActivities,
    scopedCompanies,
    scopedPipelines,
    commercialPackages,
    correspondenceMap,
    smartDocs,
    tenders,
    inboundMail,
    mailFilingGaps,
  ]);
  const attentionQueue = attentionResult.queue;
  const shownFailures = [
    ...loadFailures,
    ...(attentionResult.failed && !loadFailures.includes("what needs attention")
      ? ["what needs attention"]
      : []),
    ...(attentionResult.documentFailed && !loadFailures.includes("document knowledge")
      ? ["document knowledge"]
      : []),
  ];

  useEffect(() => {
    void hydrateAttentionSetAside(user.email).catch(() => undefined);
  }, [user.email]);


  // The headline and the list below share one deduplicated set — counts cannot disagree.
  const dismissedKey = useSyncExternalStore(
    subscribeDismissedAttention,
    () => listDismissedAttentionIds().join("\n"),
    () => "",
  );
  const focusQueue = useMemo(() => {
    const ids = new Set(dismissedKey ? dismissedKey.split("\n") : []);
    return omitDismissed(dedupeQueueByCompany(attentionQueue), ids);
  }, [attentionQueue, dismissedKey]);
  const leadItem = flattenAttentionQueue(focusQueue, { includeHealthy: false })[0];

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.altKey && event.key.toLowerCase() === "a" && !event.metaKey && !event.ctrlKey) {
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
          return;
        }
        const focused = document.activeElement?.closest?.("[data-row-verb]");
        const lead =
          focused instanceof HTMLElement
            ? focused
            : document.querySelector<HTMLElement>("[data-today-action]");
        if (!lead) return;
        event.preventDefault();
        lead.focus();
        lead.click();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const upcomingTasks = useMemo(() => {
    const live = filterActivitiesToLiveEntities(scopedActivities, {
      companies: scopedCompanies,
      pipelines: scopedPipelines,
    });
    const surfaced = new Set(
      flattenAttentionQueue(attentionQueue, { includeHealthy: true }).map(
        (row) => row.sourceObjectId,
      ),
    );
    return countUpcomingTasks(live, user.displayName, surfaced);
  }, [scopedActivities, scopedCompanies, scopedPipelines, attentionQueue, user.displayName]);

  const myWorkQueue = useMemo(
    () =>
      buildMyWorkQueue({
        user,
        companies: scopedCompanies,
        pipelines: scopedPipelines,
        activities: scopedActivities,
      }),
    [user, scopedCompanies, scopedPipelines, scopedActivities],
  );

  const recentActivity = data.recentActivities.slice(0, 4);

  return (
    <WorkspaceChrome>
        <WorkspaceHeader
          scope="Today"
          title={ownerFilter ? `${ownerFilter} — needs attention` : "What needs attention"}
          context={
            ownerFilter
              ? `Work for ${ownerFilter}`
              : attentionSortLine(
                  flattenAttentionQueue(focusQueue, { includeHealthy: false }),
                )
          }
          actions={<RoleSwitcher companies={scopedCompanies} />}
        />

        <WorkspaceMain>
          <WorkspaceStack>
            {shownFailures.length > 0 ? (
              <div role="alert" className="border border-thermal-red/30 bg-thermal-red/[0.06] px-4 py-3">
                <p className="text-sm text-carbon-blue">
                  Could not load {shownFailures.join(", ")}. The list below may be incomplete.
                </p>
                <button
                  type="button"
                  onClick={() => router.refresh()}
                  className="mt-2 text-[13px] font-semibold text-upcycle-orange hover:underline"
                >
                  Try again
                </button>
              </div>
            ) : null}

            {ownerFilter ? (
              <p className="text-[13px] text-carbon-blue/70">
                Showing work for {ownerFilter}.{" "}
                <Link href="/" className="font-semibold text-carbon-blue hover:text-upcycle-orange">
                  Clear filter
                </Link>
              </p>
            ) : null}

            <IntelligenceLead
              eyebrow="Today"
              title={todayHeadline(focusQueue, shownFailures)}
              summary={
                [
                  leadItem && isQuietRelationship(leadItem.ruleId)
                    ? attentionImpact(leadItem)
                    : undefined,
                  attentionSummaryLine(focusQueue),
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              vitals={
                leadItem
                  ? [
                      {
                        label: attentionWho(leadItem).label,
                        value: attentionStatusLabel(leadItem),
                      },
                    ]
                  : undefined
              }
              action={
                leadItem ? (
                  <button
                    type="button"
                    data-today-action
                    onClick={() => doVerb(leadItem)}
                    className="inline-flex min-h-9 max-w-full items-center whitespace-normal rounded-md bg-upcycle-orange px-3 py-2 text-left text-sm font-medium leading-snug text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange active:scale-[0.98]"
                  >
                    {sentenceCaseAction(leadItem.suggestedAiAction)}
                    <span className="ml-2 text-[11px] font-semibold opacity-80">Alt+A</span>
                  </button>
                ) : undefined
              }
            />

            <WorkspacePanel title="The queue">
              <MyAttentionPanel
                queue={focusQueue}
                ownerFilter={ownerFilter}
                loadFailed={shownFailures.length > 0}
                onDoVerb={doVerb}
                onScheduleMeeting={scheduleMeeting}
                userEmail={user.email}
                userDisplayName={user.displayName}
              />
            </WorkspacePanel>

            <SmartAssistCopilotHost
              compact
              suppressNames={[
                ...new Set(
                  flattenAttentionQueue(focusQueue, { includeHealthy: false }).flatMap((item) =>
                    [item.companyName, item.companyId].filter((value): value is string => Boolean(value)),
                  ),
                ),
              ]}
            />

            {!ownerFilter ? (
              <CollapsibleSection
                title={`From your team · ${myWorkQueue.assigned.length + myWorkQueue.watching.length}`}
                tier="nice-to-have"
              >
                <MyWorkPanel queue={myWorkQueue} limit={5} />
              </CollapsibleSection>
            ) : null}

            {upcomingTasks > 0 ? (
              <p className="px-1 text-xs text-muted-foreground">
                {upcomingTasks} more {upcomingTasks === 1 ? "task" : "tasks"} due this week ·{" "}
                <Link
                  href="/activities"
                  className="font-medium text-carbon-blue hover:text-upcycle-orange"
                >
                  Open Activities
                </Link>
              </p>
            ) : null}

            {recentActivity.length > 0 ? (
              <CollapsibleSection title="Recent activity" tier="expert">
                <ul className="space-y-2">
                  {recentActivity.map((activity) => (
                    <li key={activity.ActivityID}>
                      <Link
                        href={`/activities/${activity.ActivityID}`}
                        className="text-sm text-carbon-blue/70 hover:text-upcycle-orange"
                      >
                        <span className="font-medium">{activity.Subject}</span>
                        {activity.Company?.Title ? (
                          <span className="text-carbon-blue/50"> · {activity.Company.Title}</span>
                        ) : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              </CollapsibleSection>
            ) : null}

            {data.nextBestActions.length > 0 ? (
              <CollapsibleSection title="Portfolio recommendations" tier="nice-to-have">
                <PortfolioRecommendationsPanel recommendations={data.nextBestActions} />
              </CollapsibleSection>
            ) : null}
            <ActivityCreateWizard
              open={activityPreset !== null}
              intent={callPlan ? "call-plan" : undefined}
              personName={callPlan?.personName}
              companyLabel={callPlan?.companyName}
              assignmentNote={callPlan?.assignmentNote}
              onClose={() => {
                setActivityPreset(null);
                setCallPlan(null);
              }}
              onCreated={() => {
                setActivityPreset(null);
                setCallPlan(null);
                router.refresh();
              }}
              companies={scopedCompanies}
              pipelines={scopedPipelines}
              preset={activityPreset ?? undefined}
              defaultOwner={user}
            />
            {assist.EmailAssistantModal}
          </WorkspaceStack>
        </WorkspaceMain>
    </WorkspaceChrome>
  );
}
