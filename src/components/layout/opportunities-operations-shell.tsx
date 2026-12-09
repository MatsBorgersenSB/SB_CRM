"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWhenChanged } from "@/hooks/use-when-changed";
import { OpportunitiesKanbanBoard } from "@/components/opportunity/opportunities-kanban-board";
import { OpportunitiesOperationsTable } from "@/components/opportunity/opportunities-operations-table";
import { OpportunityCreateModal } from "@/components/opportunity/opportunity-create-modal";
import { OpportunityImportDealsPanel } from "@/components/opportunity/opportunity-import-deals-panel";
import {
  OpportunitiesWorkspaceHeader,
  type OpportunitiesWorkspaceTool,
} from "@/components/opportunity/opportunities-workspace-header";
import { QuickImportPanel } from "@/components/companies/quick-import-panel";
import { WorkspaceChrome } from "@/components/layout/workspace-chrome";
import { FilterToolbar } from "@/components/ui/filter-toolbar";
import { WorkspaceTopBar } from "@/components/ui/workspace-top-bar";
import { WorkspaceMain, WorkspaceStack } from "@/components/ui/workspace-main";
import { useAuth } from "@/context/auth-context";
import { useWorkspaceFilterBridge } from "@/hooks/use-workspace-filter-bridge";
import { rankCommercialViability } from "@/lib/commercial-viability-engine";
import {
  buildOpportunityOperationsWorkspace,
  buildOpportunityUnderstandingSnapshot,
  filterOpportunityOperationsByOwner,
  filterOpportunityOperationsByStages,
  filterOpportunityOperationsRows,
  OPPORTUNITY_OPERATIONS_FILTERS,
  searchOpportunityOperationsRows,
  sortOpportunityOperationsRows,
  type OpportunityOperationsFilter,
} from "@/lib/opportunity-operations-data";
import {
  filterCompaniesForUser,
  filterPipelinesForUser,
} from "@/lib/permissions";
import { EDITORIAL_GAP_BLOCK } from "@/lib/editorial-design-system";
import { stagePatch, type SalesPipelineId } from "@/lib/sales-pipelines";
import type { Activity } from "@/types/activity";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Company } from "@/types/company";
import type { PipelineRow, SalesStageId } from "@/types/pipeline";
import type { ViabilityRecommendation } from "@/types/commercial-viability";
import type { FilterDefinition, WorkspaceFilterValues } from "@/types/workspace-filters";
import { normalizeMultiFilter, normalizeSingleFilter } from "@/types/workspace-filters";

type OpportunitiesOperationsShellProps = {
  companies: Company[];
  pipelines: PipelineRow[];
  activities: Activity[];
  commercialPackages: CommercialPackage[];
};

const STAGE_FILTERS = [
  { value: "prospecting", label: "Prospecting" },
  { value: "feedstock", label: "Feedstock Analysis" },
  { value: "contract", label: "Contract Negotiation" },
];

const RECOMMENDATION_FILTERS: Array<{ value: ViabilityRecommendation | "all"; label: string }> = [
  { value: "all", label: "Any recommendation" },
  { value: "pursue", label: "Pursue" },
  { value: "qualify", label: "Qualify first" },
  { value: "deprioritize", label: "Deprioritize" },
  { value: "walk_away", label: "Walk away" },
];

const ATTENTION_FILTERS = [
  { value: "all", label: "Any attention" },
  { value: "needs_attention", label: "Needs attention" },
  { value: "healthy", label: "Healthy" },
];

type OpportunitiesViewMode = "list" | "tiles";
const VIEW_MODE_KEY = "smartcrm.opportunities.view";
const PIPELINE_KEY = "smartcrm.opportunities.pipeline";

const OPPORTUNITY_FILTER_KEYS = ["view", "stage", "cvm", "attention"] as const;

const DEFAULT_FILTERS: WorkspaceFilterValues = {
  view: "my_opportunities",
  stage: [],
  cvm: "all",
  attention: "all",
};

export function OpportunitiesOperationsShell({
  companies,
  pipelines,
  activities,
  commercialPackages,
}: OpportunitiesOperationsShellProps) {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const urlDisplay = searchParams.get("display");
  const urlPipeline = searchParams.get("pipeline");
  const [toolbarFilters, setToolbarFilters] = useState<WorkspaceFilterValues>(DEFAULT_FILTERS);
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("all");
  const [activeTool, setActiveTool] = useState<OpportunitiesWorkspaceTool>(null);
  const [createdPipelines, setCreatedPipelines] = useState<PipelineRow[]>([]);
  const [createdCompanies, setCreatedCompanies] = useState<Company[]>([]);
  const [viewMode, setViewMode] = useState<OpportunitiesViewMode>(() =>
    urlDisplay === "list" || urlDisplay === "tiles" ? urlDisplay : "list",
  );
  const [pipelineId, setPipelineId] = useState<SalesPipelineId>(() =>
    urlPipeline === "project-sales" || urlPipeline === "offer-sales"
      ? urlPipeline
      : "project-sales",
  );
  const [stageOverrides, setStageOverrides] = useState<Record<string, SalesStageId>>({});

  useEffect(() => {
    try {
      if (urlDisplay !== "list" && urlDisplay !== "tiles") {
        const savedView = window.localStorage.getItem(VIEW_MODE_KEY);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate view preference from localStorage after mount
        if (savedView === "list" || savedView === "tiles") setViewMode(savedView);
      }
      if (urlPipeline !== "project-sales" && urlPipeline !== "offer-sales") {
        const savedPipeline = window.localStorage.getItem(PIPELINE_KEY);
        if (savedPipeline === "project-sales" || savedPipeline === "offer-sales") {
          setPipelineId(savedPipeline);
        }
      }
    } catch {
      /* storage unavailable — defaults are fine */
    }
  }, [urlDisplay, urlPipeline]);

  useWhenChanged([urlDisplay, urlPipeline], () => {
    if (urlDisplay === "list" || urlDisplay === "tiles") {
      setViewMode(urlDisplay);
    }
    if (urlPipeline === "project-sales" || urlPipeline === "offer-sales") {
      setPipelineId(urlPipeline);
    }
  }, { runOnMount: false });

  const changeViewMode = useCallback((mode: OpportunitiesViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }, []);

  const changePipeline = useCallback((id: SalesPipelineId) => {
    setPipelineId(id);
    try {
      window.localStorage.setItem(PIPELINE_KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  const overrideStage = useCallback((dealId: string, stage: SalesStageId | null) => {
    setStageOverrides((current) => {
      const next = { ...current };
      if (stage === null) delete next[dealId];
      else next[dealId] = stage;
      return next;
    });
  }, []);

  const applyBridge = useCallback(
    (patch: { filters?: WorkspaceFilterValues; search?: string; owner?: string }) => {
      if (patch.filters) setToolbarFilters((current) => ({ ...current, ...patch.filters }));
      if (patch.search !== undefined) setSearch(patch.search);
      if (patch.owner !== undefined) setOwner(patch.owner);
    },
    [],
  );

  useWorkspaceFilterBridge("opportunities", [...OPPORTUNITY_FILTER_KEYS], applyBridge, DEFAULT_FILTERS);
  useWorkspaceFilterBridge("cvm", [...OPPORTUNITY_FILTER_KEYS], applyBridge, DEFAULT_FILTERS);

  const scopedCompanies = useMemo(() => {
    const base = filterCompaniesForUser(companies, user);
    const byId = new Map(base.map((company) => [company.CompanyID, company]));
    for (const company of createdCompanies) {
      byId.set(company.CompanyID, company);
    }
    return Array.from(byId.values());
  }, [companies, createdCompanies, user]);

  const livePipelines = useMemo(() => {
    const byId = new Map<string, PipelineRow>();
    for (const row of pipelines) byId.set(row.id, row);
    for (const row of createdPipelines) byId.set(row.id, row);
    return Array.from(byId.values()).map((row) => {
      const stage = stageOverrides[row.id];
      return stage ? { ...row, ...stagePatch(stage) } : row;
    });
  }, [pipelines, createdPipelines, stageOverrides]);

  const scopedPipelines = useMemo(
    () => filterPipelinesForUser(livePipelines, user, companies),
    [livePipelines, user, companies],
  );

  const workspace = useMemo(
    () =>
      buildOpportunityOperationsWorkspace(
        scopedPipelines,
        scopedCompanies,
        activities,
        commercialPackages,
        user,
      ),
    [scopedPipelines, scopedCompanies, activities, commercialPackages, user],
  );

  const cvmByDeal = useMemo(() => {
    const ranked = rankCommercialViability(
      scopedPipelines,
      scopedCompanies,
      activities,
      commercialPackages,
    );
    return new Map(ranked.map((item) => [item.dealId, item.recommendation]));
  }, [scopedPipelines, scopedCompanies, activities, commercialPackages]);

  const ownerOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const row of workspace.rows) {
      if (row.ownerLabel) labels.add(row.ownerLabel);
    }
    return Array.from(labels)
      .sort()
      .map((label) => ({ value: label, label }));
  }, [workspace.rows]);

  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        id: "view",
        label: "View",
        mode: "single",
        emptyValue: "all",
        options: OPPORTUNITY_OPERATIONS_FILTERS.map((item) => ({
          value: item.id,
          label: item.label,
        })),
      },
      {
        id: "stage",
        label: "Stage",
        mode: "multi",
        options: STAGE_FILTERS,
      },
      {
        id: "cvm",
        label: "Recommendation",
        mode: "single",
        emptyValue: "all",
        options: RECOMMENDATION_FILTERS.map((item) => ({ value: item.value, label: item.label })),
      },
      {
        id: "attention",
        label: "Attention",
        mode: "single",
        emptyValue: "all",
        options: ATTENTION_FILTERS.map((item) => ({ value: item.value, label: item.label })),
      },
    ],
    [],
  );

  const filteredRows = useMemo(() => {
    const view = normalizeSingleFilter(
      toolbarFilters.view,
      "all",
    ) as OpportunityOperationsFilter;
    const stages = normalizeMultiFilter(toolbarFilters.stage);
    const cvm = normalizeSingleFilter(toolbarFilters.cvm, "all") as ViabilityRecommendation | "all";
    const attention = normalizeSingleFilter(toolbarFilters.attention, "all");

    let rows = filterOpportunityOperationsRows(workspace.rows, view, user);
    rows = filterOpportunityOperationsByStages(rows, stages);
    rows = filterOpportunityOperationsByOwner(rows, owner);
    rows = searchOpportunityOperationsRows(rows, search);

    if (attention === "needs_attention") rows = rows.filter((row) => row.needsAttention);
    if (attention === "healthy") rows = rows.filter((row) => row.isHealthy);

    if (cvm !== "all") {
      rows = rows.filter((row) => cvmByDeal.get(row.dealId) === cvm);
    }

    return sortOpportunityOperationsRows(rows);
  }, [workspace.rows, toolbarFilters, user, owner, search, cvmByDeal]);

  const primaryFocusDealId = filteredRows[0]?.dealId ?? null;
  const understanding = useMemo(
    () => buildOpportunityUnderstandingSnapshot(filteredRows),
    [filteredRows],
  );

  const handleFilterChange = useCallback((id: string, value: string | string[]) => {
    setToolbarFilters((current) => ({ ...current, [id]: value }));
  }, []);

  const handleClearAllFilters = useCallback(() => {
    setToolbarFilters(DEFAULT_FILTERS);
    setSearch("");
    setOwner("all");
  }, []);

  const handleOpportunityCreated = useCallback((deal: PipelineRow) => {
    setCreatedPipelines((current) =>
      current.some((row) => row.id === deal.id) ? current : [...current, deal],
    );
    setActiveTool(null);
  }, []);

  const handleCompanyCreated = useCallback((company: Company) => {
    setCreatedCompanies((current) =>
      current.some((row) => row.CompanyID === company.CompanyID)
        ? current
        : [...current, company],
    );
  }, []);

  const handleQuickImported = useCallback((company: Company) => {
    setCreatedCompanies((current) =>
      current.some((row) => row.CompanyID === company.CompanyID)
        ? current
        : [...current, company],
    );
  }, []);

  const handleToolChange = useCallback((tool: OpportunitiesWorkspaceTool) => {
    setActiveTool(tool);
  }, []);

  return (
    <WorkspaceChrome>
      <WorkspaceTopBar icon="opportunity" title="Opportunities" />

      <WorkspaceMain>
        <WorkspaceStack>
          <section className="dashboard-card flex min-h-0 flex-col overflow-hidden p-4 sm:p-6">
            <OpportunitiesWorkspaceHeader
              role={user.role}
              activeTool={activeTool}
              onToolChange={handleToolChange}
            />

            {activeTool === "quick-import" ? (
              <div className="mt-4">
                <QuickImportPanel
                  embedded
                  role={user.role}
                  companies={scopedCompanies}
                  onImported={handleQuickImported}
                />
              </div>
            ) : null}

            {activeTool === "import-deals" ? (
              <div className="mt-4">
                <OpportunityImportDealsPanel onClose={() => setActiveTool(null)} />
              </div>
            ) : null}

            <div className={`mt-6 ${EDITORIAL_GAP_BLOCK}`}>
              <div>
                <h2 className="text-lg font-semibold leading-snug tracking-tight text-carbon-blue">
                  {understanding.headline}
                </h2>
                <p className="mt-1 text-[13px] text-carbon-blue/65">{understanding.subline}</p>
              </div>

              <div>
                <FilterToolbar
                  filters={filterDefinitions}
                  values={toolbarFilters}
                  onChange={handleFilterChange}
                  search={search}
                  onSearchChange={setSearch}
                  searchPlaceholder="Search opportunities…"
                  owners={ownerOptions}
                  ownerValue={owner}
                  onOwnerChange={setOwner}
                  entityLabel="Opportunities"
                  totalCount={workspace.rows.length}
                  filteredCount={filteredRows.length}
                  defaultValues={DEFAULT_FILTERS}
                  onClearAll={handleClearAllFilters}
                />
                <div className="mt-3 flex justify-end">
                  <div
                    role="group"
                    aria-label="Opportunity view"
                    className="inline-flex rounded-lg border border-carbon-blue/15 p-0.5"
                  >
                    {(["list", "tiles"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={viewMode === mode}
                        onClick={() => changeViewMode(mode)}
                        className={`rounded-md px-3 py-1 text-[13px] font-medium transition-colors ${
                          viewMode === mode
                            ? "bg-carbon-blue text-white"
                            : "text-carbon-blue hover:bg-carbon-blue/5"
                        }`}
                      >
                        {mode === "list" ? "List" : "Tiles"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-3">
                  {viewMode === "tiles" ? (
                    <OpportunitiesKanbanBoard
                      rows={filteredRows}
                      deals={scopedPipelines}
                      role={user.role}
                      pipelineId={pipelineId}
                      onPipelineChange={changePipeline}
                      onStageOverride={overrideStage}
                    />
                  ) : (
                    <OpportunitiesOperationsTable
                      rows={filteredRows}
                      primaryFocusDealId={primaryFocusDealId}
                    />
                  )}
                </div>
              </div>
            </div>
          </section>
        </WorkspaceStack>
      </WorkspaceMain>

      <OpportunityCreateModal
        open={activeTool === "new-opportunity"}
        onClose={() => setActiveTool(null)}
        onCreated={handleOpportunityCreated}
        onCompanyCreated={handleCompanyCreated}
        companies={scopedCompanies}
        role={user.role}
      />
    </WorkspaceChrome>
  );
}
