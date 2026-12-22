"use client";

import { CreateMenu } from "@/components/layout/create-menu";
import { WorkspaceModeNav } from "@/components/ui/workspace-mode-nav";
import { useUniversalSearchOptional } from "@/context/universal-search-context";
import { jumpToWorkspaceSection } from "@/lib/workspace-section-jump";
import type { ActivityWorkspaceContext } from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { CreateActivityInput } from "@/types/activity";
import {
  OPPORTUNITY_MISSION_CONTROL_VIEWS,
  type OpportunityMissionControlView,
} from "@/types/opportunity-mission-control";

/**
 * Same hover language as Project.
 * Understanding skips Risks — opportunities have no risk registry.
 */
const OPPORTUNITY_VIEW_CHILDREN: Partial<
  Record<OpportunityMissionControlView, { id: string; label: string }[]>
> = {
  overview: [
    { id: "status", label: "Status" },
    { id: "stakeholders", label: "People" },
  ],
  understanding: [
    { id: "findings", label: "Findings" },
    { id: "gaps", label: "Gaps" },
  ],
  work: [
    { id: "activities", label: "Tasks" },
    { id: "emails", label: "Mail" },
    { id: "documents", label: "Documents" },
    { id: "meetings", label: "Meetings" },
  ],
  ask: [{ id: "open-ask", label: "Open Ask" }],
};

export function OpportunityMissionControlTabBar({
  active,
  onChange,
  activityContext,
  companies = [],
  pipelines = [],
  hiddenViews,
  mailTo,
}: {
  hiddenViews?: readonly OpportunityMissionControlView[];
  active: OpportunityMissionControlView;
  onChange: (view: OpportunityMissionControlView) => void;
  activityContext: ActivityWorkspaceContext;
  companies?: Company[];
  pipelines?: PipelineRow[];
  documentCount?: number;
  mailTo?: string;
}) {
  const search = useUniversalSearchOptional();
  const preset: Partial<CreateActivityInput> = {
    Company: activityContext.companyId
      ? { CompanyID: activityContext.companyId }
      : null,
    Contact: activityContext.contactId
      ? { ContactID: activityContext.contactId }
      : null,
    Deal: activityContext.dealId ? { DealID: activityContext.dealId } : null,
    ProjectId: activityContext.projectId ?? null,
    ProjectName: activityContext.projectName ?? null,
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 sm:flex-1">
        <WorkspaceModeNav
          ariaLabel="Mission control"
          items={OPPORTUNITY_MISSION_CONTROL_VIEWS.filter(
            (view) => !hiddenViews?.includes(view.id),
          ).map((view) => ({
            id: view.id,
            label: view.label,
            children: OPPORTUNITY_VIEW_CHILDREN[view.id],
          }))}
          active={active}
          onChange={(id) => onChange(id as OpportunityMissionControlView)}
          onChildSelect={(_parent, childId) => {
            if (childId === "open-ask") {
              search?.openSearch({ mode: "ask" });
              return;
            }
            jumpToWorkspaceSection(childId);
          }}
        />
      </div>
      <CreateMenu
        variant="header"
        activityPreset={preset}
        companies={companies}
        pipelines={pipelines}
        mailTo={mailTo}
        meetingSubject={activityContext.dealName}
      />
    </div>
  );
}
