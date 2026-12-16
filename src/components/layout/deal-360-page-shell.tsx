"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { deal360Href } from "@/types/relationship-navigation";
import { recordWorkspaceVisit } from "@/lib/recent-workspace-visits";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { notFound } from "next/navigation";
import { RoleSwitcher } from "@/components/auth/role-switcher";
import { Deal360LivingWorkspace } from "@/components/opportunity/deal-360-living-workspace";
import { WorkspaceChrome } from "@/components/layout/workspace-chrome";
import { WorkspaceMain } from "@/components/ui/workspace-main";
import {
  WorkspaceSectionNav,
  type WorkspaceSectionNavItem,
} from "@/components/ui/workspace-section-nav";
import { jumpToWorkspaceSection } from "@/lib/workspace-section-jump";
import { useAuth } from "@/context/auth-context";
import type { Company } from "@/types/company";
import { syncPipelineRecord, deleteDealRecord } from "@/lib/sync-pipeline";
import { buildDealAttentionItems } from "@/lib/smart-attention-engine";
import {
  filterCompaniesForUser,
  filterPipelinesForUser,
  canManageOpportunityStakeholders,
  canDeleteOpportunity,
} from "@/lib/permissions";
import type { Activity } from "@/types/activity";
import type { CommercialPackage } from "@/types/commercial-package";
import type { PipelineRow } from "@/types/pipeline";
import { isOpportunityActionTab } from "@/types/opportunity-actions";
import { isOpportunityWorkspaceTab } from "@/types/opportunity-workspace";

function hasCapturedUnderstanding(
  row: PipelineRow | undefined,
): boolean {
  if (!row?.understanding) return false;
  const fields = row.understanding.fields ?? {};
  const notes = row.understanding.discoveryNotes ?? {};
  const findings = row.understanding.findings ?? [];
  return (
    Object.keys(fields).length > 0 ||
    Object.keys(notes).length > 0 ||
    findings.length > 0
  );
}

function mergeDealPreservingUnderstanding(
  current: PipelineRow | undefined,
  incoming: PipelineRow | undefined,
): PipelineRow | undefined {
  if (!incoming) return incoming;
  if (!current || current.id !== incoming.id) return incoming;
  if (hasCapturedUnderstanding(incoming) || !hasCapturedUnderstanding(current)) {
    return incoming;
  }
  return { ...incoming, understanding: current.understanding };
}

export function Deal360PageShell({
  dealId,
  companies,
  pipelines,
  activities,
  commercialPackages,
}: {
  dealId: string;
  companies: Company[];
  pipelines: PipelineRow[];
  activities: Activity[];
  commercialPackages: CommercialPackage[];
}) {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams.get("tab");

  const scopedCompanies = useMemo(
    () => filterCompaniesForUser(companies, user),
    [companies, user],
  );
  const scopedPipelines = useMemo(
    () => filterPipelinesForUser(pipelines, user, companies),
    [pipelines, user, companies],
  );

  const dealKey = dealId.trim().toLowerCase();
  const matchDeal = useCallback(
    (row: { id: string }) => row.id.toLowerCase() === dealKey,
    [dealKey],
  );

  const initialPipeline =
    scopedPipelines.find(matchDeal) ??
    // Non–client-lead: allow resolve from full portfolio if scope filter was empty
    (user.role === "client_lead" ? undefined : pipelines.find(matchDeal));
  const [pipeline, setPipeline] = useState(initialPipeline);
  const [navSections, setNavSections] = useState<WorkspaceSectionNavItem[]>([]);

  useEffect(() => {
    if (!pipeline) return;
    const linkedCompany = scopedCompanies.find(
      (c) =>
        c.pipelineIds?.includes(pipeline.id) ||
        pipeline.linkedCompanyIds?.includes(c.CompanyID),
    );
    recordWorkspaceVisit({
      kind: "opportunity",
      id: pipeline.id,
      label: pipeline.assetName,
      subtitle: linkedCompany?.Title,
      href: deal360Href(pipeline.id),
    });
  }, [pipeline, scopedCompanies]);

  useEffect(() => {
    const incoming =
      scopedPipelines.find(matchDeal) ??
      (user.role === "client_lead" ? undefined : pipelines.find(matchDeal));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync local optimistic deal state when upstream pipelines refresh
    setPipeline((current) => mergeDealPreservingUnderstanding(current, incoming));
  }, [scopedPipelines, pipelines, matchDeal, user.role]);

  const attentionItems = useMemo(() => {
    if (!pipeline) return [];
    return buildDealAttentionItems(
      pipeline.id,
      scopedCompanies,
      scopedPipelines,
      activities,
      commercialPackages,
    );
  }, [pipeline, scopedCompanies, scopedPipelines, activities, commercialPackages]);

  const handleAssignTeamMember = useCallback(
    async (contactId: string, projectRole: string) => {
      if (!pipeline || !canManageOpportunityStakeholders(user.role)) return;

      const team = [...(pipeline.team ?? []), { contactId, projectRole }];
      const updated = await syncPipelineRecord(pipeline.id, { team }, user.role);
      setPipeline(updated);
    },
    [pipeline, user.role],
  );

  const handleRemoveTeamMember = useCallback(
    async (contactId: string) => {
      if (!pipeline || !canManageOpportunityStakeholders(user.role)) return;

      const team = (pipeline.team ?? []).filter((member) => member.contactId !== contactId);
      const updated = await syncPipelineRecord(pipeline.id, { team }, user.role);
      setPipeline(updated);
    },
    [pipeline, user.role],
  );

  const handleUpdateTeamMemberRole = useCallback(
    async (contactId: string, projectRole: string) => {
      if (!pipeline || !canManageOpportunityStakeholders(user.role)) return;

      const team = (pipeline.team ?? []).map((member) =>
        member.contactId === contactId ? { ...member, projectRole } : member,
      );
      const updated = await syncPipelineRecord(pipeline.id, { team }, user.role);
      setPipeline(updated);
    },
    [pipeline, user.role],
  );

  const handlePipelinePatch = useCallback(
    async (patch: Partial<PipelineRow>) => {
      if (!pipeline) return;
      const optimistic: PipelineRow = { ...pipeline, ...patch };
      setPipeline(optimistic);
      try {
        const updated = await syncPipelineRecord(pipeline.id, patch, user.role);
        setPipeline({
          ...optimistic,
          ...updated,
          understanding:
            updated.understanding ??
            patch.understanding ??
            optimistic.understanding,
        });
      } catch (error) {
        setPipeline(pipeline);
        throw error;
      }
    },
    [pipeline, user.role],
  );

  const handleOpportunityDelete = useCallback(async () => {
    if (!pipeline || !canDeleteOpportunity(user.role)) return;
    await deleteDealRecord(pipeline.id, user.role);
    router.push("/opportunities");
    router.refresh();
  }, [pipeline, router, user.role]);

  useEffect(() => {
    if (!tabParam) return;
    const aliases: Record<string, string> = {
      overview: "",
      intelligence: "view=understanding",
      knowledge: "view=understanding",
      influence: "view=understanding",
      meetings: "view=work#meetings",
      emails: "view=work#emails",
      viability: "view=work",
      cvm: "view=work",
      commercial: "view=work",
    };
    const resolved = aliases[tabParam];
    if (resolved !== undefined) {
      const url = resolved
        ? `/opportunities/${dealId}?${resolved}`
        : `/opportunities/${dealId}`;
      router.replace(url, { scroll: false });
      return;
    }
    if (isOpportunityActionTab(tabParam) && !searchParams.get("view")) {
      router.replace(`/opportunities/${dealId}?view=work#${tabParam}`, { scroll: false });
      return;
    }
    if (isOpportunityWorkspaceTab(tabParam) && !searchParams.get("view")) {
      router.replace(`/opportunities/${dealId}?view=work#${tabParam}`, { scroll: false });
    }
  }, [tabParam, dealId, router, searchParams]);

  if (!pipeline) {
    notFound();
  }

  return (
    <WorkspaceChrome>
        <header className="sticky top-0 z-10 flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-carbon-blue/8 bg-[var(--dashboard-surface)]/95 px-4 py-1.5 backdrop-blur-sm lg:h-11 lg:flex-nowrap lg:py-0">
          <nav
            aria-label="Breadcrumb"
            className="order-1 min-w-0 shrink truncate text-[12px] text-carbon-blue/55"
          >
            <Link
              href="/opportunities"
              className="font-semibold text-carbon-blue/65 hover:text-upcycle-orange"
            >
              Opportunities
            </Link>
            <span aria-hidden className="text-carbon-blue/25">
              {" / "}
            </span>
            <button
              type="button"
              onClick={() => jumpToWorkspaceSection("top")}
              title="Scroll to top (G then 0)"
              className="cursor-pointer font-semibold text-carbon-blue transition-colors hover:text-upcycle-orange"
            >
              {pipeline.assetName}
            </button>
          </nav>
          <div className="order-3 flex w-full min-w-0 justify-start lg:order-2 lg:w-auto lg:flex-1 lg:justify-center">
            <WorkspaceSectionNav items={navSections} ariaLabel="Opportunity sections" />
          </div>
          <div className="order-2 shrink-0 lg:order-3">
            <RoleSwitcher companies={scopedCompanies} />
          </div>
        </header>

        <WorkspaceMain>
          <Deal360LivingWorkspace
            pipeline={pipeline}
            companies={scopedCompanies}
            pipelines={scopedPipelines}
            commercialPackages={commercialPackages}
            activities={activities}
            attentionItems={attentionItems}
            dealTeam={{
              team: pipeline.team ?? [],
              onAssign: handleAssignTeamMember,
              onRemove: handleRemoveTeamMember,
              onUpdateRole: handleUpdateTeamMemberRole,
              readOnly: !canManageOpportunityStakeholders(user.role),
            }}
            role={user.role}
            onPipelinePatch={handlePipelinePatch}
            onOpportunityDelete={
              canDeleteOpportunity(user.role) ? handleOpportunityDelete : undefined
            }
            onNavSectionsChange={setNavSections}
          />
        </WorkspaceMain>
    </WorkspaceChrome>
  );
}
