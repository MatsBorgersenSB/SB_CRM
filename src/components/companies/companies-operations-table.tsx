"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CompanyOperationsRow } from "@/lib/company-operations-data";
import type { CompanyListColumnVisibility } from "@/lib/company-list-columns";
import { CompanyTypeBadges } from "@/components/companies/company-type-badges";
import { CompanyOwnerSelect } from "@/components/companies/company-owner-select";
import { SeverityIcon } from "@/components/ui/smartcrm-icon";
import {
  WorkspaceTable,
  WorkspaceTableBody,
  WorkspaceTableBodyCell,
  WorkspaceTableBodyRow,
  WorkspaceTableHead,
  WorkspaceTableHeadCell,
  WorkspaceTableHeadRow,
} from "@/components/ui/workspace-table";
import type { Company, SharePointPerson } from "@/types/company";
import type { StandardBioUserRecord } from "@/types/user-access";
import { company360Href } from "@/types/company-360";

type SortKey =
  | "company"
  | "relationship"
  | "whatMatters"
  | "industry"
  | "pipeline"
  | "owner";

/** Columns whose first click prefers descending (higher / more recent first). */
const DESC_FIRST_KEYS: ReadonlySet<SortKey> = new Set(["pipeline"]);

/**
 * Companies list — five decision columns, plus optional fields from Columns.
 * Company · Posture · What matters · [Industry/Sector] · Pipeline · Owner
 */
export function CompaniesOperationsTable({
  rows,
  companies,
  columnVisibility,
  assignableUsers = [],
  canReassignOwner = false,
  canManage = false,
  savingOwnerId = null,
  onOwnerChange,
}: {
  rows: CompanyOperationsRow[];
  companies: Company[];
  columnVisibility: CompanyListColumnVisibility;
  assignableUsers?: StandardBioUserRecord[];
  canReassignOwner?: boolean;
  /** Show row Edit / Open manage menu when the user may maintain companies. */
  canManage?: boolean;
  savingOwnerId?: string | null;
  onOwnerChange?: (companyId: string, owner: SharePointPerson) => void;
}) {
  const showIndustrySector = columnVisibility.industrySector;
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    if (sort.key === "industry" && !showIndustrySector) return rows;

    const text = (row: CompanyOperationsRow): string | null => {
      switch (sort.key) {
        case "company":
          return row.companyName.trim() || null;
        case "relationship":
          return row.companyTypesLabel.trim() || null;
        case "whatMatters":
          return row.attentionLabel?.trim() || null;
        case "industry": {
          const industry = row.industry.trim();
          const sectors = row.sectors.join(", ").trim();
          const label = [industry, sectors].filter(Boolean).join(" ").trim();
          return label || null;
        }
        case "owner":
          return row.ownerLabel?.trim() || null;
        default:
          return null;
      }
    };

    const dirFactor = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      // Empty values always sink to the bottom, whichever direction.
      if (sort.key === "pipeline") {
        const av = a.openOpportunities > 0 ? a.pipelineValue : null;
        const bv = b.openOpportunities > 0 ? b.pipelineValue : null;
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        if (av !== bv) return (av - bv) * dirFactor;
        return (a.openOpportunities - b.openOpportunities) * dirFactor;
      }
      const av = text(a);
      const bv = text(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return av.localeCompare(bv, undefined, { sensitivity: "base", numeric: true }) * dirFactor;
    });
  }, [rows, sort, showIndustrySector]);

  /** Click cycles: ascending → descending → original order (pipeline starts desc). */
  const toggleSort = (key: SortKey) =>
    setSort((prev) => {
      const firstDir = DESC_FIRST_KEYS.has(key) ? "desc" : "asc";
      if (!prev || prev.key !== key) return { key, dir: firstDir };
      return prev.dir === firstDir ? { key, dir: firstDir === "asc" ? "desc" : "asc" } : null;
    });
  const dirFor = (key: SortKey) => (sort?.key === key ? sort.dir : null);

  if (rows.length === 0) {
    return (
      <p className="text-sm text-carbon-blue/65">
        No companies match this filter. Try another view or broaden your search.
      </p>
    );
  }

  return (
    <WorkspaceTable freezeHeader>
      <colgroup>
        <col className={showIndustrySector ? "w-[17%]" : "w-[21%]"} />
        <col className={showIndustrySector ? "w-[11%]" : "w-[13%]"} />
        <col className={showIndustrySector ? "w-[26%]" : "w-[34%]"} />
        {showIndustrySector ? <col className="w-[13%]" /> : null}
        <col className={showIndustrySector ? "w-[12%]" : "w-[12%]"} />
        <col className={showIndustrySector ? "w-[14%]" : "w-[14%]"} />
        {canManage ? <col className="w-[7%]" /> : null}
      </colgroup>
      <WorkspaceTableHead>
        <WorkspaceTableHeadRow>
          <WorkspaceTableHeadCell sortDirection={dirFor("company")} onSort={() => toggleSort("company")}>
            Company
          </WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell
            sortDirection={dirFor("relationship")}
            onSort={() => toggleSort("relationship")}
          >
            Relationship
          </WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell
            sortDirection={dirFor("whatMatters")}
            onSort={() => toggleSort("whatMatters")}
          >
            What matters
          </WorkspaceTableHeadCell>
          {showIndustrySector ? (
            <WorkspaceTableHeadCell
              sortDirection={dirFor("industry")}
              onSort={() => toggleSort("industry")}
            >
              Industry / Sector
            </WorkspaceTableHeadCell>
          ) : null}
          <WorkspaceTableHeadCell
            align="right"
            sortDirection={dirFor("pipeline")}
            onSort={() => toggleSort("pipeline")}
          >
            Pipeline
          </WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell sortDirection={dirFor("owner")} onSort={() => toggleSort("owner")}>
            Owner
          </WorkspaceTableHeadCell>
          {canManage ? (
            <WorkspaceTableHeadCell className="w-[1%] text-right">
              <span className="sr-only">Manage</span>
            </WorkspaceTableHeadCell>
          ) : null}
        </WorkspaceTableHeadRow>
      </WorkspaceTableHead>
      <WorkspaceTableBody>
        {sortedRows.map((row) => (
          <WorkspaceTableBodyRow key={row.companyId}>
            <WorkspaceTableBodyCell>
              <Link
                href={row.companyHref}
                className="line-clamp-2 break-words font-semibold text-carbon-blue hover:text-upcycle-orange"
                title={row.companyName}
              >
                {row.companyName}
              </Link>
              {row.locationLabel && row.locationLabel !== "—" ? (
                <span
                  className="block truncate text-[12px] text-carbon-blue/65"
                  title={row.locationLabel}
                >
                  {row.locationLabel}
                </span>
              ) : null}
            </WorkspaceTableBodyCell>
            <WorkspaceTableBodyCell>
              <CompanyTypeBadges types={row.companyTypes} size="sm" compact />
            </WorkspaceTableBodyCell>
            <WorkspaceTableBodyCell>
              {row.attentionLabel ? (
                <span className="flex min-w-0 max-w-full items-start gap-1.5" title={row.attentionLabel}>
                  <SeverityIcon severity={row.attentionSeverity} size="sm" className="mt-0.5 shrink-0" />
                  <span className="line-clamp-2 text-carbon-blue">{row.attentionLabel}</span>
                </span>
              ) : null}
            </WorkspaceTableBodyCell>
            {showIndustrySector ? (
              <WorkspaceTableBodyCell>
                <IndustrySectorCell industry={row.industry} sectors={row.sectors} />
              </WorkspaceTableBodyCell>
            ) : null}
            <WorkspaceTableBodyCell className="text-right">
              {row.openOpportunities > 0 ? (
                <Link
                  href={row.opportunitiesHref}
                  className="block font-semibold tabular-nums text-carbon-blue hover:text-upcycle-orange"
                >
                  {row.pipelineValueLabel}
                  <span className="block text-[13px] font-normal text-carbon-blue/65">
                    {row.openOpportunities} open
                  </span>
                </Link>
              ) : null}
            </WorkspaceTableBodyCell>
            <WorkspaceTableBodyCell>
              {canReassignOwner && onOwnerChange ? (
                <CompanyOwnerSelect
                  appearance="inline"
                  label={`Owner for ${row.companyName}`}
                  companies={companies}
                  assignableUsers={assignableUsers}
                  extraUsers={row.accountOwner ? [row.accountOwner] : []}
                  value={row.accountOwner}
                  disabled={savingOwnerId === row.companyId}
                  onChange={(owner) => onOwnerChange(row.companyId, owner)}
                />
              ) : row.ownerQueueHref && row.ownerLabel ? (
                <Link
                  href={row.ownerQueueHref}
                  className="block truncate text-carbon-blue hover:text-upcycle-orange"
                  title={row.ownerLabel}
                >
                  {row.ownerLabel}
                </Link>
              ) : (
                <span className="text-carbon-blue/65">Unassigned</span>
              )}
            </WorkspaceTableBodyCell>
            {canManage ? (
              <WorkspaceTableBodyCell className="text-right">
                <CompanyRowManageMenu
                  companyName={row.companyName}
                  openHref={row.companyHref}
                  editHref={`${company360Href(row.companyId)}?edit=1`}
                />
              </WorkspaceTableBodyCell>
            ) : null}
          </WorkspaceTableBodyRow>
        ))}
      </WorkspaceTableBody>
    </WorkspaceTable>
  );
}

function CompanyRowManageMenu({
  companyName,
  openHref,
  editHref,
}: {
  companyName: string;
  openHref: string;
  editHref: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-flex justify-end">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Manage ${companyName}`}
        title="Manage"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center border border-carbon-blue/12 px-2 py-0.5 text-[12px] font-semibold tracking-wider text-carbon-blue/50 transition-colors hover:border-upcycle-orange/30 hover:text-upcycle-orange"
      >
        ···
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 min-w-[9.5rem] border border-carbon-blue/15 bg-white py-1 shadow-lg"
        >
          <Link
            role="menuitem"
            href={openHref}
            className="block px-3 py-1.5 text-left text-[12px] text-carbon-blue/75 hover:bg-carbon-blue/[0.04] hover:text-upcycle-orange"
            onClick={() => setOpen(false)}
          >
            Open
          </Link>
          <Link
            role="menuitem"
            href={editHref}
            className="block px-3 py-1.5 text-left text-[12px] text-carbon-blue/75 hover:bg-carbon-blue/[0.04] hover:text-upcycle-orange"
            onClick={() => setOpen(false)}
          >
            Edit
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function IndustrySectorCell({
  industry,
  sectors,
}: {
  industry: string;
  sectors: string[];
}) {
  const sectorsLabel = sectors.length > 0 ? sectors.join(", ") : "";
  if (!industry && !sectorsLabel) {
    return <span className="text-carbon-blue/45">—</span>;
  }

  return (
    <div className="min-w-0">
      {industry ? (
        <span className="block truncate text-carbon-blue" title={industry}>
          {industry}
        </span>
      ) : null}
      {sectorsLabel ? (
        <span
          className={`block truncate text-[12px] text-carbon-blue/65 ${industry ? "" : "text-carbon-blue"}`}
          title={sectorsLabel}
        >
          {sectorsLabel}
        </span>
      ) : null}
    </div>
  );
}
