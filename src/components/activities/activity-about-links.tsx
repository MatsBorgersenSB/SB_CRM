"use client";

/**
 * Always-visible “About this meeting” strip on the activity briefing page.
 * Link Contact, Company, Opportunity, and/or Project without opening Edit.
 * Apple posture: one job, chips + search, auto-save on every change.
 */

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Building2, Plus, Search, Target, User, X } from "lucide-react";
import type { ActivityProjectOption } from "@/components/activities/activity-create-wizard";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";
import { getContactDisplayName } from "@/types/contact";
import type { PipelineRow } from "@/types/pipeline";
import { syncActivityUpdate } from "@/lib/sync-activity";

type PickerKind = "person" | "company" | "opportunity" | "project";

type Props = {
  activity: Activity;
  companies: Company[];
  pipelines: PipelineRow[];
  onUpdated: (next: Activity) => void;
};

function resolveInitialCompanyId(activity: Activity, companies: Company[]): string {
  const explicit = activity.ExplicitCompanyIds?.[0];
  if (explicit) return explicit;
  const byTitle = activity.Company?.Title?.trim();
  if (!byTitle) return "";
  return companies.find((c) => c.Title === byTitle)?.CompanyID ?? "";
}

function resolveInitialContactIds(activity: Activity): string[] {
  const ids = new Set<string>(activity.LinkedContactIds ?? []);
  for (const s of activity.Stakeholders ?? []) {
    if (s.contactId) ids.add(s.contactId);
  }
  return [...ids];
}

function Chip({
  href,
  label,
  onRemove,
  muted,
}: {
  href?: string;
  label: string;
  onRemove?: () => void;
  muted?: boolean;
}) {
  const body = (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 border px-2.5 py-1 text-[12.5px] ${
        muted
          ? "border-dashed border-carbon-blue/20 bg-carbon-blue/[0.03] text-carbon-blue/65"
          : "border-carbon-blue/12 bg-white text-carbon-blue"
      }`}
    >
      <span className="truncate">{label}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove();
          }}
          className="shrink-0 text-carbon-blue/40 transition-colors hover:text-red-600"
          aria-label={`Remove ${label}`}
        >
          <X className="size-3" strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
  if (href) {
    return (
      <Link href={href} className="max-w-full hover:opacity-90">
        {body}
      </Link>
    );
  }
  return body;
}

function SearchPicker({
  open,
  onClose,
  placeholder,
  options,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  placeholder: string;
  options: Array<{ id: string; label: string; hint?: string }>;
  onPick: (id: string) => void;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = options.filter((o) => {
    if (!q) return true;
    return (
      o.label.toLowerCase().includes(q) || (o.hint?.toLowerCase().includes(q) ?? false)
    );
  });

  return (
    <div
      ref={rootRef}
      className="absolute left-0 right-0 top-full z-30 mt-1.5 border border-carbon-blue/12 bg-white shadow-lg"
      role="listbox"
      id={listId}
    >
      <div className="flex items-center gap-2 border-b border-carbon-blue/8 px-3 py-2">
        <Search className="size-3.5 shrink-0 text-carbon-blue/40" strokeWidth={2} />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-transparent text-[13px] text-carbon-blue outline-none placeholder:text-carbon-blue/40"
          aria-controls={listId}
        />
      </div>
      <ul className="max-h-56 overflow-y-auto py-1">
        {filtered.length === 0 ? (
          <li className="px-3 py-2.5 text-[12.5px] text-carbon-blue/50">No matches</li>
        ) : (
          filtered.slice(0, 40).map((option) => (
            <li key={option.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-carbon-blue/[0.04]"
                onClick={() => {
                  onPick(option.id);
                  onClose();
                }}
              >
                <span className="text-[13px] font-medium text-carbon-blue">{option.label}</span>
                {option.hint ? (
                  <span className="text-[11.5px] text-carbon-blue/50">{option.hint}</span>
                ) : null}
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

export function ActivityAboutLinks({ activity, companies, pipelines, onUpdated }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerKind | null>(null);
  const [projects, setProjects] = useState<ActivityProjectOption[]>([]);

  const [contactIds, setContactIds] = useState(() => resolveInitialContactIds(activity));
  const [companyIds, setCompanyIds] = useState(() => {
    const ids = new Set<string>(activity.ExplicitCompanyIds ?? []);
    const primary = resolveInitialCompanyId(activity, companies);
    if (primary) ids.add(primary);
    return [...ids];
  });
  const [dealId, setDealId] = useState(activity.Deal?.Title ?? "");
  const [projectId, setProjectId] = useState(activity.ProjectId?.trim() ?? "");

  // Keep local chips in sync when parent refreshes activity (e.g. Outlook sync)
  const [syncedActivity, setSyncedActivity] = useState(activity);
  if (syncedActivity !== activity) {
    setSyncedActivity(activity);
    setContactIds(resolveInitialContactIds(activity));
    const ids = new Set<string>(activity.ExplicitCompanyIds ?? []);
    const primary = resolveInitialCompanyId(activity, companies);
    if (primary) ids.add(primary);
    setCompanyIds([...ids]);
    setDealId(activity.Deal?.Title ?? "");
    setProjectId(activity.ProjectId?.trim() ?? "");
  }

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/projects", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { projects?: ActivityProjectOption[] } | null) => {
        if (!cancelled && Array.isArray(payload?.projects)) {
          setProjects(payload.projects);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const allContacts = useMemo(
    () =>
      companies.flatMap((c) =>
        c.contacts.map((ct) => ({
          contact: ct,
          companyId: c.CompanyID,
          companyName: c.Title,
        })),
      ),
    [companies],
  );

  const persist = useCallback(
    async (next: {
      contactIds: string[];
      companyIds: string[];
      dealId: string;
      projectId: string;
    }) => {
      setSaving(true);
      setError(null);
      try {
        const primaryContactId = next.contactIds[0] ?? "";
        const primaryCompanyId = next.companyIds[0] ?? "";
        const selectedProject = projects.find((p) => p.id === next.projectId);
        const projectName = next.projectId
          ? selectedProject?.name?.trim() ||
            (next.projectId === activity.ProjectId?.trim()
              ? activity.ProjectName?.trim() || next.projectId
              : next.projectId)
          : null;

        const updated = await syncActivityUpdate(activity.ActivityID, {
          LinkedContactIds: next.contactIds,
          ExplicitCompanyIds: next.companyIds,
          Contact: primaryContactId
            ? ({ ContactID: primaryContactId } as unknown as Activity["Contact"])
            : null,
          Company: primaryCompanyId
            ? ({ CompanyID: primaryCompanyId } as unknown as Activity["Company"])
            : null,
          Deal: next.dealId
            ? ({ DealID: next.dealId } as unknown as Activity["Deal"])
            : null,
          LinkedDeals: next.dealId ? [{ Id: 0, Title: next.dealId }] : [],
          ProjectId: next.projectId || null,
          ProjectName: projectName,
        });
        onUpdated(updated);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not save links.");
      } finally {
        setSaving(false);
      }
    },
    [activity.ActivityID, activity.ProjectId, activity.ProjectName, onUpdated, projects],
  );

  const hasAnyLink =
    contactIds.length > 0 || companyIds.length > 0 || Boolean(dealId) || Boolean(projectId);

  const contactOptions = allContacts
    .filter((row) => !contactIds.includes(row.contact.ContactID))
    .map((row) => ({
      id: row.contact.ContactID,
      label: row.contact.Title?.trim() || getContactDisplayName(row.contact),
      hint: row.companyName,
    }));

  const companyOptions = companies
    .filter((c) => !companyIds.includes(c.CompanyID))
    .map((c) => ({ id: c.CompanyID, label: c.Title }));

  const opportunityOptions = pipelines
    .filter((p) => p.id !== dealId)
    .map((p) => ({
      id: p.id,
      label: p.assetName || p.code || p.id,
      hint: p.code && p.code !== p.assetName ? p.code : undefined,
    }));

  const projectOptions = projects
    .filter((p) => p.id !== projectId)
    .map((p) => ({
      id: p.id,
      label: p.name && p.name !== p.id ? p.name : p.id,
      hint: p.name && p.name !== p.id ? p.id : undefined,
    }));

  const selectedDeal = pipelines.find((p) => p.id === dealId);
  const selectedProject = projects.find((p) => p.id === projectId);
  const derivedCompanyIds = (activity.DerivedCompanyIds ?? []).filter(
    (id) => !companyIds.includes(id),
  );

  const addButtonClass =
    "inline-flex items-center gap-1 border border-dashed border-carbon-blue/20 bg-transparent px-2.5 py-1 text-[12px] font-medium text-carbon-blue/55 transition-colors hover:border-upcycle-orange/50 hover:text-upcycle-orange disabled:opacity-50";

  return (
    <section
      aria-label="About this meeting"
      className="relative border border-carbon-blue/10 bg-white px-4 py-3.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
          About this meeting
        </p>
        {saving ? (
          <span className="text-[11px] text-carbon-blue/45">Saving…</span>
        ) : null}
      </div>

      {!hasAnyLink ? (
        <div className="mt-2.5">
          <p className="text-[15px] font-medium tracking-tight text-carbon-blue">
            Who is this about?
          </p>
          <p className="mt-1 max-w-xl text-[13px] leading-snug text-carbon-blue/60">
            Link a person, company, and optionally an opportunity or project — so SmartCRM
            knows where this belongs.
          </p>
        </div>
      ) : null}

      <div className="relative mt-3 space-y-2.5">
        {/* People */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex w-16 shrink-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/45">
            <User className="size-3" strokeWidth={2} />
            People
          </span>
          {contactIds.map((id) => {
            const row = allContacts.find((c) => c.contact.ContactID === id);
            const label = row
              ? row.contact.Title?.trim() || getContactDisplayName(row.contact)
              : id;
            return (
              <Chip
                key={id}
                href={`/contacts/${encodeURIComponent(id)}`}
                label={label}
                onRemove={() => {
                  const next = contactIds.filter((cid) => cid !== id);
                  setContactIds(next);
                  void persist({
                    contactIds: next,
                    companyIds,
                    dealId,
                    projectId,
                  });
                }}
              />
            );
          })}
          <button
            type="button"
            disabled={saving}
            className={addButtonClass}
            onClick={() => setPicker(picker === "person" ? null : "person")}
          >
            <Plus className="size-3" strokeWidth={2} />
            Person
          </button>
        </div>

        {/* Companies */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex w-16 shrink-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/45">
            <Building2 className="size-3" strokeWidth={2} />
            Company
          </span>
          {companyIds.map((id) => {
            const company = companies.find((c) => c.CompanyID === id);
            return (
              <Chip
                key={id}
                href={`/companies/${encodeURIComponent(id)}`}
                label={company?.Title ?? id}
                onRemove={() => {
                  const next = companyIds.filter((cid) => cid !== id);
                  setCompanyIds(next);
                  void persist({
                    contactIds,
                    companyIds: next,
                    dealId,
                    projectId,
                  });
                }}
              />
            );
          })}
          {derivedCompanyIds.map((id) => {
            const company = companies.find((c) => c.CompanyID === id);
            return (
              <Chip
                key={`derived-${id}`}
                href={`/companies/${encodeURIComponent(id)}`}
                label={`${company?.Title ?? id} · via person`}
                muted
              />
            );
          })}
          <button
            type="button"
            disabled={saving}
            className={addButtonClass}
            onClick={() => setPicker(picker === "company" ? null : "company")}
          >
            <Plus className="size-3" strokeWidth={2} />
            Company
          </button>
        </div>

        {/* Work context: Opportunity / Project */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex w-16 shrink-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/45">
            <Target className="size-3" strokeWidth={2} />
            Work
          </span>
          {dealId ? (
            <Chip
              href={`/opportunities/${encodeURIComponent(dealId)}`}
              label={selectedDeal?.assetName || selectedDeal?.code || dealId}
              onRemove={() => {
                setDealId("");
                void persist({
                  contactIds,
                  companyIds,
                  dealId: "",
                  projectId,
                });
              }}
            />
          ) : (
            <button
              type="button"
              disabled={saving}
              className={addButtonClass}
              onClick={() => setPicker(picker === "opportunity" ? null : "opportunity")}
            >
              <Plus className="size-3" strokeWidth={2} />
              Opportunity
            </button>
          )}
          {projectId ? (
            <Chip
              href={`/projects/${encodeURIComponent(projectId)}`}
              label={
                selectedProject?.name && selectedProject.name !== projectId
                  ? selectedProject.name
                  : activity.ProjectName?.trim() || projectId
              }
              onRemove={() => {
                setProjectId("");
                void persist({
                  contactIds,
                  companyIds,
                  dealId,
                  projectId: "",
                });
              }}
            />
          ) : (
            <button
              type="button"
              disabled={saving}
              className={addButtonClass}
              onClick={() => setPicker(picker === "project" ? null : "project")}
            >
              <Plus className="size-3" strokeWidth={2} />
              Project
            </button>
          )}
        </div>

        <SearchPicker
          key={picker === "person" ? "person-open" : "person-closed"}
          open={picker === "person"}
          onClose={() => setPicker(null)}
          placeholder="Search people…"
          options={contactOptions}
          onPick={(id) => {
            const row = allContacts.find((c) => c.contact.ContactID === id);
            const nextContacts = [...contactIds, id];
            const nextCompanies = [...companyIds];
            if (row?.companyId && !nextCompanies.includes(row.companyId)) {
              nextCompanies.push(row.companyId);
            }
            setContactIds(nextContacts);
            setCompanyIds(nextCompanies);
            void persist({
              contactIds: nextContacts,
              companyIds: nextCompanies,
              dealId,
              projectId,
            });
          }}
        />
        <SearchPicker
          key={picker === "company" ? "company-open" : "company-closed"}
          open={picker === "company"}
          onClose={() => setPicker(null)}
          placeholder="Search companies…"
          options={companyOptions}
          onPick={(id) => {
            const next = [...companyIds, id];
            setCompanyIds(next);
            void persist({
              contactIds,
              companyIds: next,
              dealId,
              projectId,
            });
          }}
        />
        <SearchPicker
          key={picker === "opportunity" ? "opportunity-open" : "opportunity-closed"}
          open={picker === "opportunity"}
          onClose={() => setPicker(null)}
          placeholder="Search opportunities…"
          options={opportunityOptions}
          onPick={(id) => {
            setDealId(id);
            const dealCompany = companies.find((c) => c.pipelineIds?.includes(id));
            const nextCompanies = [...companyIds];
            if (dealCompany && !nextCompanies.includes(dealCompany.CompanyID)) {
              nextCompanies.push(dealCompany.CompanyID);
              setCompanyIds(nextCompanies);
            }
            void persist({
              contactIds,
              companyIds: nextCompanies,
              dealId: id,
              projectId,
            });
          }}
        />
        <SearchPicker
          key={picker === "project" ? "project-open" : "project-closed"}
          open={picker === "project"}
          onClose={() => setPicker(null)}
          placeholder="Search projects…"
          options={projectOptions}
          onPick={(id) => {
            setProjectId(id);
            const proj = projects.find((p) => p.id === id);
            const nextCompanies = [...companyIds];
            let nextDeal = dealId;
            if (proj?.linkedCompanyId && !nextCompanies.includes(proj.linkedCompanyId)) {
              nextCompanies.push(proj.linkedCompanyId);
              setCompanyIds(nextCompanies);
            }
            if (proj?.linkedDealId && !nextDeal) {
              nextDeal = proj.linkedDealId;
              setDealId(nextDeal);
            }
            void persist({
              contactIds,
              companyIds: nextCompanies,
              dealId: nextDeal,
              projectId: id,
            });
          }}
        />
      </div>

      {error ? (
        <p role="alert" className="mt-2 text-[12px] text-red-600">
          {error}
        </p>
      ) : null}
    </section>
  );
}
