"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BulkImportPanel } from "@/components/companies/bulk-import-panel";
import { CompaniesActionBar } from "@/components/companies/companies-action-bar";
import { CompaniesColumnsControl } from "@/components/companies/companies-columns-control";
import { CompaniesOperationsTable } from "@/components/companies/companies-operations-table";
import {
  CompaniesWorkspaceHeader,
  type CompaniesWorkspaceTool,
} from "@/components/companies/companies-workspace-header";
import { QuickImportPanel } from "@/components/companies/quick-import-panel";
import { WebsiteDiscoveryPanel } from "@/components/companies/website-discovery-panel";
import { ContactSpreadsheetImportPanel } from "@/components/contacts/contact-spreadsheet-import-panel";
import { WorkspaceChrome } from "@/components/layout/workspace-chrome";
import { FilterToolbar } from "@/components/ui/filter-toolbar";
import { WorkspaceMain, WorkspaceStack } from "@/components/ui/workspace-main";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import { WorkspaceNotice } from "@/components/ui/workspace-feedback";
import { WorkspaceTopBar } from "@/components/ui/workspace-top-bar";
import { useAuth } from "@/context/auth-context";
import { useEscapeKey } from "@/hooks/use-escape-key";
import { useWorkspaceFilterBridge } from "@/hooks/use-workspace-filter-bridge";
import {
  defaultCompanyListColumnVisibility,
  readCompanyListColumnVisibility,
  writeCompanyListColumnVisibility,
  type CompanyListColumnVisibility,
  type CompanyListOptionalColumnId,
} from "@/lib/company-list-columns";
import {
  buildCompanyOperationsWorkspace,
  COMPANY_ATTENTION_FILTERS,
  COMPANY_OPERATIONS_FILTERS,
  COMPANY_TYPE_FILTERS,
  filterCompanyOperationsByAttention,
  filterCompanyOperationsByHealth,
  filterCompanyOperationsByOwner,
  filterCompanyOperationsByTypes,
  filterCompanyOperationsRows,
  searchCompanyOperationsRows,
  sortCompanyOperationsRows,
  type CompanyAttentionFilter,
  type CompanyOperationsFilter,
} from "@/lib/company-operations-data";
import {
  canCreateCompany,
  canReassignCompanyOwner,
  filterCompaniesForUser,
} from "@/lib/permissions";
import { syncCompanyRecord } from "@/lib/sync-company";
import type { CorrespondenceByCompanyId } from "@/lib/company-correspondence";
import type { Activity } from "@/types/activity";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Company, SharePointPerson } from "@/types/company";
import type { StandardBioUserRecord } from "@/types/user-access";
import { company360Href } from "@/types/company-360";
import type { PipelineRow } from "@/types/pipeline";
import type { FilterDefinition, WorkspaceFilterValues } from "@/types/workspace-filters";
import { normalizeMultiFilter, normalizeSingleFilter } from "@/types/workspace-filters";

type CompaniesOperationsShellProps = {
  companies: Company[];
  pipelines: PipelineRow[];
  activities: Activity[];
  commercialPackages: CommercialPackage[];
  /** Synced Outlook mail recency by CompanyID — counts as a touch in health and last contact. */
  correspondence?: CorrespondenceByCompanyId | null;
  assignableUsers?: StandardBioUserRecord[];
};

const COMPANY_HEALTH_FILTERS = [
  { id: "all", label: "All Health" },
  { id: "healthy", label: "Healthy" },
  { id: "weak", label: "Weak" },
  { id: "strategic", label: "Strategic" },
] as const;

const COMPANY_FILTER_KEYS = ["type", "view", "attention", "health"] as const;

const DEFAULT_FILTERS: WorkspaceFilterValues = {
  type: [],
  view: "all",
  attention: "all",
  health: "all",
};

function createToolFromSearchParam(value: string | null): CompaniesWorkspaceTool {
  const key = value?.trim().toLowerCase() ?? "";
  if (key === "company" || key === "new-company" || key === "1" || key === "true") {
    return "new-company";
  }
  if (key === "quick-import") return "quick-import";
  if (key === "website-discovery") return "website-discovery";
  if (key === "spreadsheet-import") return "spreadsheet-import";
  if (key === "bulk-import") return "bulk-import";
  return null;
}

export function CompaniesOperationsShell({
  companies,
  pipelines,
  activities,
  commercialPackages,
  correspondence = null,
  assignableUsers = [],
}: CompaniesOperationsShellProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const [companyRows, setCompanyRows] = useState(companies);
  const [prevCompanies, setPrevCompanies] = useState(companies);
  const [toolbarFilters, setToolbarFilters] = useState<WorkspaceFilterValues>(DEFAULT_FILTERS);
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("all");
  const [activeTool, setActiveTool] = useState<CompaniesWorkspaceTool>(null);
  const closeActiveTool = useCallback(() => setActiveTool(null), []);
  useEscapeKey(Boolean(activeTool), closeActiveTool);

  // Deep link: /companies?create=company (also accepts legacy ?tools=1)
  useEffect(() => {
    const fromCreate = createToolFromSearchParam(searchParams.get("create"));
    const fromTools =
      searchParams.get("tools") === "1" ? ("new-company" as const) : null;
    const next = fromCreate ?? fromTools;
    if (!next) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot deep link into create tool
    setActiveTool(next);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("create");
    params.delete("tools");
    const qs = params.toString();
    router.replace(qs ? `/companies?${qs}` : "/companies", { scroll: false });
  }, [searchParams, router]);
  const [savingOwnerId, setSavingOwnerId] = useState<string | null>(null);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);
  const [columnVisibility, setColumnVisibility] = useState<CompanyListColumnVisibility>(
    defaultCompanyListColumnVisibility,
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate Columns preference from localStorage after mount
    setColumnVisibility(readCompanyListColumnVisibility());
  }, []);

  if (prevCompanies !== companies) {
    setPrevCompanies(companies);
    setCompanyRows(companies);
  }

  const handleColumnVisibilityChange = useCallback(
    (id: CompanyListOptionalColumnId, visible: boolean) => {
      setColumnVisibility((current) => {
        const next = { ...current, [id]: visible };
        writeCompanyListColumnVisibility(next);
        return next;
      });
    },
    [],
  );

  const applyBridge = useCallback(
    (patch: { filters?: WorkspaceFilterValues; search?: string; owner?: string }) => {
      if (patch.filters) setToolbarFilters((current) => ({ ...current, ...patch.filters }));
      if (patch.search !== undefined) setSearch(patch.search);
      if (patch.owner !== undefined) setOwner(patch.owner);
    },
    [],
  );

  useWorkspaceFilterBridge("companies", [...COMPANY_FILTER_KEYS], applyBridge, DEFAULT_FILTERS);

  const visibleCompanies = useMemo(
    () => filterCompaniesForUser(companyRows, user),
    [companyRows, user],
  );

  const workspace = useMemo(
    () =>
      buildCompanyOperationsWorkspace(
        visibleCompanies,
        pipelines,
        activities,
        commercialPackages,
        user,
        correspondence,
      ),
    [visibleCompanies, pipelines, activities, commercialPackages, user, correspondence],
  );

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
        id: "type",
        label: "Type",
        mode: "multi",
        options: COMPANY_TYPE_FILTERS.filter((item) => item.id !== "all").map((item) => ({
          value: item.id,
          label: item.label,
        })),
      },
      {
        id: "view",
        label: "View",
        mode: "single",
        emptyValue: "all",
        options: COMPANY_OPERATIONS_FILTERS.map((item) => ({ value: item.id, label: item.label })),
      },
      {
        id: "attention",
        label: "Attention",
        mode: "single",
        emptyValue: "all",
        options: COMPANY_ATTENTION_FILTERS.map((item) => ({ value: item.id, label: item.label })),
      },
      {
        id: "health",
        label: "Health",
        mode: "single",
        emptyValue: "all",
        options: COMPANY_HEALTH_FILTERS.map((item) => ({ value: item.id, label: item.label })),
      },
    ],
    [],
  );

  const filteredRows = useMemo(() => {
    const view = normalizeSingleFilter(toolbarFilters.view, "all") as CompanyOperationsFilter;
    const attention = normalizeSingleFilter(
      toolbarFilters.attention,
      "all",
    ) as CompanyAttentionFilter;
    const health = normalizeSingleFilter(toolbarFilters.health, "all");
    const types = normalizeMultiFilter(toolbarFilters.type);

    return sortCompanyOperationsRows(
      searchCompanyOperationsRows(
        filterCompanyOperationsByOwner(
          filterCompanyOperationsByHealth(
            filterCompanyOperationsByAttention(
              filterCompanyOperationsByTypes(filterCompanyOperationsRows(workspace.rows, view), types),
              attention,
            ),
            health,
          ),
          owner,
        ),
        search,
      ),
    );
  }, [workspace.rows, toolbarFilters, owner, search]);

  const handleFilterChange = useCallback((id: string, value: string | string[]) => {
    setToolbarFilters((current) => ({ ...current, [id]: value }));
  }, []);

  const handleClearAllFilters = useCallback(() => {
    setToolbarFilters(DEFAULT_FILTERS);
    setSearch("");
    setOwner("all");
  }, []);

  const upsertCompany = useCallback((company: Company) => {
    setCompanyRows((current) => {
      const exists = current.some((record) => record.CompanyID === company.CompanyID);
      if (exists) {
        return current.map((record) =>
          record.CompanyID === company.CompanyID ? company : record,
        );
      }
      return [...current, company];
    });
  }, []);

  const handleCompanyCreated = useCallback(
    (company: Company) => {
      upsertCompany(company);
      setActiveTool(null);
      router.push(company360Href(company));
    },
    [router, upsertCompany],
  );

  const handleImported = useCallback(
    (company: Company) => {
      upsertCompany(company);
      router.refresh();
    },
    [router, upsertCompany],
  );

  const handleOwnerChange = useCallback(
    async (companyId: string, owner: SharePointPerson) => {
      setSavingOwnerId(companyId);
      setOwnerError(null);
      setOwnerNotice(null);
      try {
        const updated = await syncCompanyRecord(companyId, { AccountOwner: owner });
        upsertCompany(updated);
        setOwnerNotice(
          `Responsibility for ${updated.Title} assigned to ${owner.Title} — they have been informed.`,
        );
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("smartcrm:notifications-refresh"));
        }
      } catch (error) {
        console.error("[companies] Could not change account owner", error);
        setOwnerError("The account owner was not changed. Nothing was lost — please try again.");
      } finally {
        setSavingOwnerId(null);
      }
    },
    [upsertCompany],
  );

  return (
    <WorkspaceChrome>
      <WorkspaceTopBar icon="company" title="Companies" />

      <WorkspaceMain>
        <WorkspaceStack>
          <section className="dashboard-card flex min-h-0 flex-col overflow-hidden p-4 sm:p-6">
            <CompaniesWorkspaceHeader
              role={user.role}
              activeTool={activeTool}
              onToolChange={setActiveTool}
            />

            {ownerError ? (
              <WorkspaceNotice onDismiss={() => setOwnerError(null)}>{ownerError}</WorkspaceNotice>
            ) : null}
            {ownerNotice ? (
              <WorkspaceNotice tone="info" onDismiss={() => setOwnerNotice(null)}>
                {ownerNotice}
              </WorkspaceNotice>
            ) : null}

            {activeTool === "new-company" ? (
              <div className="mt-4">
                <CompaniesActionBar
                  embedded
                  open
                  onOpenChange={(open) => {
                    if (!open) setActiveTool(null);
                  }}
                  onCreated={handleCompanyCreated}
                  role={user.role}
                  companies={visibleCompanies}
                  assignableUsers={assignableUsers}
                />
              </div>
            ) : null}

            {activeTool === "quick-import" ? (
              <div className="mt-4">
                <QuickImportPanel
                  embedded
                  role={user.role}
                  companies={companyRows}
                  onImported={handleImported}
                  onRunWebsiteDiscovery={() => setActiveTool("website-discovery")}
                />
              </div>
            ) : null}

            {activeTool === "website-discovery" ? (
              <div className="mt-4">
                <WebsiteDiscoveryPanel
                  embedded
                  role={user.role}
                  companies={companyRows}
                  onImported={handleImported}
                />
              </div>
            ) : null}

            {activeTool === "spreadsheet-import" ? (
              <div className="mt-4">
                <ContactSpreadsheetImportPanel
                  role={user.role}
                  companies={companyRows}
                  onAdded={(company, contact) => {
                    setCompanyRows((current) => {
                      const exists = current.some((row) => row.CompanyID === company.CompanyID);
                      if (!exists) {
                        return [...current, { ...company, contacts: [contact] }];
                      }
                      return current.map((row) =>
                        row.CompanyID === company.CompanyID
                          ? { ...row, contacts: [...row.contacts, contact] }
                          : row,
                      );
                    });
                    router.refresh();
                  }}
                />
              </div>
            ) : null}

            {activeTool === "bulk-import" ? (
              <div className="mt-4">
                <BulkImportPanel embedded role={user.role} companies={companyRows} onImported={handleImported} />
              </div>
            ) : null}
          </section>

          <WorkspacePanel title="Companies" count={filteredRows.length}>
            <div className="-mx-6 -mt-5 mb-4">
              <FilterToolbar
                filters={filterDefinitions}
                values={toolbarFilters}
                onChange={handleFilterChange}
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search companies…"
                owners={ownerOptions}
                ownerValue={owner}
                onOwnerChange={setOwner}
                entityLabel="Companies"
                totalCount={workspace.rows.length}
                filteredCount={filteredRows.length}
                defaultValues={DEFAULT_FILTERS}
                onClearAll={handleClearAllFilters}
                endActions={
                  <CompaniesColumnsControl
                    visibility={columnVisibility}
                    onChange={handleColumnVisibilityChange}
                  />
                }
              />
            </div>
            <CompaniesOperationsTable
              rows={filteredRows}
              companies={visibleCompanies}
              columnVisibility={columnVisibility}
              assignableUsers={assignableUsers}
              canReassignOwner={canReassignCompanyOwner(user.role)}
              canManage={canCreateCompany(user.role)}
              savingOwnerId={savingOwnerId}
              onOwnerChange={handleOwnerChange}
            />
          </WorkspacePanel>
        </WorkspaceStack>
      </WorkspaceMain>
    </WorkspaceChrome>
  );
}
