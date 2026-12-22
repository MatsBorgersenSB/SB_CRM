"use client";

import { CreateMenu } from "@/components/layout/create-menu";
import { WorkspaceModeNav } from "@/components/ui/workspace-mode-nav";
import { useUniversalSearchOptional } from "@/context/universal-search-context";
import { jumpToWorkspaceSection } from "@/lib/workspace-section-jump";
import type { ActivityWorkspaceContext } from "@/types/activity";
import type { CreateActivityInput } from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import {
  PROJECT_MISSION_CONTROL_VIEWS,
  type ProjectMissionControlView,
} from "@/types/project-mission-control";

/** Mode-scoped hover jumps — one question per tab. */
const PROJECT_VIEW_CHILDREN: Partial<
  Record<ProjectMissionControlView, { id: string; label: string }[]>
> = {
  overview: [
    { id: "status", label: "Status" },
    { id: "stakeholders", label: "People" },
    { id: "organizations", label: "Organizations" },
  ],
  understanding: [
    { id: "findings", label: "Findings" },
    { id: "gaps", label: "Gaps" },
    { id: "risks", label: "Risks" },
  ],
  work: [
    { id: "activities", label: "Tasks" },
    { id: "emails", label: "Mail" },
    { id: "documents", label: "Documents" },
  ],
  ask: [{ id: "open-ask", label: "Open Ask" }],
};

export function ProjectMissionControlTabBar({
  active,
  onChange,
  activityContext,
  companies = [],
  pipelines = [],
}: {
  active: ProjectMissionControlView;
  onChange: (view: ProjectMissionControlView) => void;
  activityContext: ActivityWorkspaceContext;
  companies?: Company[];
  pipelines?: PipelineRow[];
  documentCount?: number;
}) {
  const search = useUniversalSearchOptional();
  const preset: Partial<CreateActivityInput> = {
    Company: activityContext.companyId
      ? { CompanyID: activityContext.companyId }
      : null,
    Deal: activityContext.dealId ? { DealID: activityContext.dealId } : null,
    ProjectId: activityContext.projectId ?? null,
    ProjectName: activityContext.projectName ?? null,
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1">
        <WorkspaceModeNav
          ariaLabel="Project mission control"
          items={PROJECT_MISSION_CONTROL_VIEWS.map((view) => ({
            id: view.id,
            label: view.label,
            children: PROJECT_VIEW_CHILDREN[view.id],
          }))}
          active={active}
          onChange={(id) => onChange(id as ProjectMissionControlView)}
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
        meetingSubject={activityContext.projectName}
      />
    </div>
  );
}
