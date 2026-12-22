"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DocumentsLibraryImport } from "@/components/documents/documents-library-import";
import { WorkspaceDocumentsBrowseTable } from "@/components/documents/workspace-documents-browse-table";
import {
  MissingCriticalDocumentRow,
  SmartDocsIntelligenceRow,
} from "@/components/smartdocs/smartdocs-intelligence-row";
import { FilterToolbar } from "@/components/ui/filter-toolbar";
import { IntelligenceLead } from "@/components/ui/intelligence-lead";
import { WorkspaceChrome } from "@/components/layout/workspace-chrome";
import { WorkspaceMain, WorkspaceStack } from "@/components/ui/workspace-main";
import { WorkspacePageTitle } from "@/components/ui/workspace-page-title";
import { WorkspaceTopBar } from "@/components/ui/workspace-top-bar";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import { useAuth } from "@/context/auth-context";
import { useWorkspaceFilterBridge } from "@/hooks/use-workspace-filter-bridge";
import { buildSmartDocsIntelligence } from "@/lib/smartdocs-intelligence-data";
import { buildAllWorkspaceDocumentRows } from "@/lib/workspace-documents-data";
import {
  applyWorkspaceDocumentTableQuery,
  buildWorkspaceDocumentFilterDefinitions,
  defaultDocumentTableQuery,
  toggleDocumentSort,
} from "@/lib/workspace-documents-table";
import { WORKSPACE_PANEL_SURFACE } from "@/lib/workspace-design-system";
import {
  filterCompaniesForUser,
  filterPipelinesForUser,
} from "@/lib/permissions";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { SmartDocLibraryRecord } from "@/types/smartdoc-library";
import type { WorkspaceFilterValues } from "@/types/workspace-filters";

const DOCUMENT_FILTER_KEYS = ["origin", "category", "type", "status", "recency"];

type DocumentsLibraryShellProps = {
  companies: Company[];
  pipelines: PipelineRow[];
  activities: Activity[];
  library: SmartDocLibraryRecord[];
};

export function DocumentsLibraryShell({
  companies,
  pipelines,
  activities,
  library: initialLibrary,
}: DocumentsLibraryShellProps) {
  const { user } = useAuth();
  const [imported, setImported] = useState<SmartDocLibraryRecord[]>([]);
  const [tableQuery, setTableQuery] = useState(defaultDocumentTableQuery);
  const library = useMemo(() => {
    if (imported.length === 0) return initialLibrary;
    const seen = new Set(initialLibrary.map((record) => record.SmartDocID));
    return [
      ...initialLibrary,
      ...imported.filter((record) => !seen.has(record.SmartDocID)),
    ];
  }, [imported, initialLibrary]);

  const applyBridge = useCallback(
    (patch: { filters?: WorkspaceFilterValues; search?: string }) => {
      setTableQuery((current) => ({
        ...current,
        filters: patch.filters ? { ...current.filters, ...patch.filters } : current.filters,
        search: patch.search ?? current.search,
      }));
    },
    [],
  );

  useWorkspaceFilterBridge("smartdocs", DOCUMENT_FILTER_KEYS, applyBridge);

  useEffect(() => {
    const hash = window.location.hash.replace("#", "");
    if (!hash) return;
    const timer = window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
    return () => window.clearTimeout(timer);
  }, []);

  const scopedCompanies = useMemo(
    () => filterCompaniesForUser(companies, user),
    [companies, user],
  );

  const scopedPipelines = useMemo(
    () => filterPipelinesForUser(pipelines, user, companies),
    [pipelines, user, companies],
  );

  const scopedLibrary = useMemo(() => {
    if (user.role !== "client_lead") return library;
    const companyIds = new Set(scopedCompanies.map((c) => c.CompanyID));
    const companyNames = new Set(scopedCompanies.map((c) => c.Title.toLowerCase()));
    const dealIds = new Set(scopedPipelines.map((p) => p.id));
    return library.filter(
      (record) =>
        (record.OwnerCompanyId && companyIds.has(record.OwnerCompanyId)) ||
        (record.DealId && dealIds.has(record.DealId)) ||
        (record.LinkedDealId && dealIds.has(record.LinkedDealId)) ||
        (record.ClientName && companyNames.has(record.ClientName.toLowerCase())),
    );
  }, [library, scopedCompanies, scopedPipelines, user.role]);

  const scopedActivities = useMemo(() => {
    if (user.role !== "client_lead") return activities;
    const companyNames = new Set(scopedCompanies.map((c) => c.Title.toLowerCase()));
    const dealIds = new Set(scopedPipelines.map((p) => p.id));
    return activities.filter(
      (activity) =>
        (activity.Company?.Title && companyNames.has(activity.Company.Title.toLowerCase())) ||
        (activity.Deal?.Title && dealIds.has(activity.Deal.Title)),
    );
  }, [activities, scopedCompanies, scopedPipelines, user.role]);

  const rows = useMemo(
    () =>
      buildAllWorkspaceDocumentRows(
        scopedLibrary,
        scopedPipelines,
        scopedCompanies,
        scopedActivities,
      ),
    [scopedLibrary, scopedPipelines, scopedCompanies, scopedActivities],
  );

  const smartDocs = useMemo(
    () =>
      buildSmartDocsIntelligence(
        scopedPipelines,
        scopedCompanies,
        scopedActivities,
        scopedLibrary,
      ),
    [scopedActivities, scopedLibrary, scopedCompanies, scopedPipelines],
  );

  const missing = smartDocs.missingCriticalDocuments;
  const topMissing = missing[0];
  const topRisk = smartDocs.knowledgeAtRisk[0];

  const filterDefinitions = useMemo(
    () => buildWorkspaceDocumentFilterDefinitions(rows),
    [rows],
  );

  const displayedRows = useMemo(
    () => applyWorkspaceDocumentTableQuery(rows, tableQuery),
    [rows, tableQuery],
  );

  const handleClearAllFilters = useCallback(() => {
    setTableQuery(defaultDocumentTableQuery());
  }, []);

  const hero = useMemo(() => {
    if (topMissing) {
      return {
        title: `Missing on ${topMissing.entityName}`,
        summary: topMissing.detail,
        actionHref: topMissing.href,
        actionLabel: "File the document",
      };
    }
    if (topRisk) {
      return {
        title: topRisk.document.displayName,
        summary: topRisk.summary,
        actionHref: topRisk.href,
        actionLabel: "Open document",
      };
    }
    return null;
  }, [topMissing, topRisk]);

  return (
    <WorkspaceChrome>
      <WorkspaceTopBar icon="document" title="Documents" />

      <WorkspaceMain>
        <WorkspaceStack>
          <section className="dashboard-card p-4 sm:p-6">
            <WorkspacePageTitle
              icon="document"
              title="Documents"
              subtitle="Every SmartDoc across companies, opportunities, and projects — what we hold, what is missing, and what to file next."
            />
          </section>

          {hero ? (
            <IntelligenceLead
              eyebrow="Needs attention"
              title={hero.title}
              summary={hero.summary}
              vitals={[
                ...(missing.length > 0
                  ? [{ label: "Missing", value: String(missing.length), highlight: true }]
                  : []),
                ...(smartDocs.overview.atRiskCount > 0
                  ? [
                      {
                        label: "At risk",
                        value: String(smartDocs.overview.atRiskCount),
                        highlight: true,
                      },
                    ]
                  : []),
              ]}
              action={
                hero.actionHref ? (
                  <Link
                    href={hero.actionHref}
                    className="inline-flex border border-upcycle-orange bg-upcycle-orange px-4 py-2 text-[13px] font-semibold text-white hover:bg-upcycle-orange/90"
                  >
                    {hero.actionLabel}
                  </Link>
                ) : undefined
              }
            />
          ) : null}

          {missing.length > 0 ? (
            <WorkspacePanel id="needs-document" title="Needs a document" count={missing.length}>
              <div className="-mx-6 -my-5">
                {missing.slice(0, 3).map((item) => (
                  <MissingCriticalDocumentRow key={item.id} item={item} />
                ))}
              </div>
            </WorkspacePanel>
          ) : null}

          {smartDocs.knowledgeAtRisk.length > 0 ? (
            <WorkspacePanel
              id="at-risk"
              title="Knowledge at risk"
              count={smartDocs.knowledgeAtRisk.length}
            >
              <div className="-mx-6 -my-5">
                {smartDocs.knowledgeAtRisk.slice(0, 3).map((item) => (
                  <SmartDocsIntelligenceRow key={item.document.id} item={item} />
                ))}
              </div>
            </WorkspacePanel>
          ) : null}

          <WorkspacePanel id="import" title="File documents">
            <DocumentsLibraryImport
              companies={scopedCompanies}
              pipelines={scopedPipelines}
              library={scopedLibrary}
              onImported={(records) =>
                setImported((current) => {
                  const seen = new Set(current.map((row) => row.SmartDocID));
                  return [
                    ...current,
                    ...records.filter((record) => !seen.has(record.SmartDocID)),
                  ];
                })
              }
            />
          </WorkspacePanel>

          <WorkspacePanel id="documents" title="Documents" count={displayedRows.length}>
            <div className="flex flex-col gap-4">
              <div className={`-mx-6 -mt-5 ${WORKSPACE_PANEL_SURFACE} rounded-none border-x-0 border-t-0`}>
                <FilterToolbar
                  filters={filterDefinitions}
                  values={tableQuery.filters}
                  onChange={(id, value) =>
                    setTableQuery((current) => ({
                      ...current,
                      filters: { ...current.filters, [id]: value },
                    }))
                  }
                  search={tableQuery.search}
                  onSearchChange={(search) =>
                    setTableQuery((current) => ({ ...current, search }))
                  }
                  searchPlaceholder="Search documents…"
                  className="border-b-0 bg-transparent px-0"
                  entityLabel="Documents"
                  totalCount={rows.length}
                  filteredCount={displayedRows.length}
                  defaultValues={defaultDocumentTableQuery().filters}
                  onClearAll={handleClearAllFilters}
                />
              </div>

              {rows.length === 0 ? (
                <p className="px-1 py-8 text-center text-sm text-carbon-blue/65">
                  Nothing filed yet. Drop a file above and confirm where it belongs.
                </p>
              ) : displayedRows.length === 0 ? (
                <p className="px-1 py-8 text-center text-sm text-carbon-blue/65">
                  No documents match your filters. Try clearing search or filters.
                </p>
              ) : (
                <div className="-mx-6 -mb-5">
                  <WorkspaceDocumentsBrowseTable
                    rows={displayedRows}
                    sortKey={tableQuery.sortKey}
                    sortDir={tableQuery.sortDir}
                    onSort={(column) =>
                      setTableQuery((current) => toggleDocumentSort(current, column))
                    }
                  />
                </div>
              )}
            </div>
          </WorkspacePanel>
        </WorkspaceStack>
      </WorkspaceMain>
    </WorkspaceChrome>
  );
}
