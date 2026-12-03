"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mail, X } from "lucide-react";
import {
  openOutlookDraft,
  type DraftApiResponse,
} from "@/components/opportunities/draft-in-outlook-button";
import { parseEmailAddressList } from "@/lib/mail-creation-helpers";
import type { UserRole } from "@/types/auth";
import type { Company } from "@/types/company";
import { getContactDisplayName } from "@/types/contact";
import type { PipelineRow } from "@/types/pipeline";

export type MailComposePreset = {
  toEmail?: string;
  ccEmail?: string;
  subject?: string;
  body?: string;
  opportunityId?: string | null;
  projectId?: string | null;
  companyId?: string | null;
  contactId?: string | null;
  conversationId?: string | null;
};

type ProjectOption = {
  id: string;
  name: string;
  status?: string;
  linkedCompanyId?: string | null;
  linkedDealId?: string | null;
};

const EMPTY_COMPANIES: Company[] = [];
const EMPTY_PIPELINES: PipelineRow[] = [];

function plainTextToHtml(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "<p>Hi,</p><p></p><p>Best regards</p>";
  const escaped = trimmed
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .split(/\n{2,}/)
    .map((para) => `<p>${para.replace(/\n/g, "<br/>")}</p>`)
    .join("");
}

function appendEmailAddress(current: string, email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return current;
  const existing = parseEmailAddressList({ toEmail: current }).toEmails;
  if (existing.includes(normalized)) return current;
  return existing.length > 0 ? `${current.trim()}, ${normalized}` : normalized;
}

function initialLinkValue(preset?: MailComposePreset): string {
  if (preset?.opportunityId) return `opp:${preset.opportunityId}`;
  if (preset?.projectId) return `proj:${preset.projectId}`;
  return "";
}

type MailComposeModalProps = {
  open: boolean;
  onClose: () => void;
  preset?: MailComposePreset;
  companies?: Company[];
  pipelines?: PipelineRow[];
  role?: UserRole;
  onCreated?: (response: DraftApiResponse) => void;
};

/**
 * SmartCRM Mail Compose Modal.
 * Creates an Outlook draft (or compose fallback) and automatically logs & stores
 * the mail on the associated Opportunity/Project, Company(ies), and Contact(s).
 */
export function MailComposeModal(props: MailComposeModalProps) {
  if (!props.open || typeof document === "undefined") return null;
  return <MailComposeModalDialog {...props} />;
}

function MailComposeModalDialog({
  onClose,
  preset,
  companies: companiesProp,
  pipelines: pipelinesProp,
  role = "superuser",
  onCreated,
}: MailComposeModalProps) {
  const [fetchedCompanies, setFetchedCompanies] = useState<Company[] | null>(null);
  const [fetchedPipelines, setFetchedPipelines] = useState<PipelineRow[] | null>(null);
  const [projects, setProjects] = useState<ProjectOption[]>([]);

  const companies = companiesProp ?? fetchedCompanies ?? EMPTY_COMPANIES;
  const pipelines = pipelinesProp ?? fetchedPipelines ?? EMPTY_PIPELINES;

  const [toInput, setToInput] = useState(() => preset?.toEmail?.trim() ?? "");
  const [ccInput, setCcInput] = useState(() => preset?.ccEmail?.trim() ?? "");
  const [showCc, setShowCc] = useState(() => Boolean(preset?.ccEmail?.trim()));
  const [subject, setSubject] = useState(() => preset?.subject?.trim() ?? "");
  const [body, setBody] = useState(() => preset?.body ?? "");
  const [linkValue, setLinkValue] = useState(() => initialLinkValue(preset));
  const [contactSearch, setContactSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => toRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, []);

  // Load companies, pipelines, and projects lazily on mount
  useEffect(() => {
    let cancelled = false;
    const tasks: Array<Promise<void>> = [];

    if (!companiesProp) {
      tasks.push(
        fetch("/api/companies", { credentials: "include" })
          .then((r) => (r.ok ? r.json() : []))
          .then((rows) => {
            if (!cancelled) setFetchedCompanies(Array.isArray(rows) ? (rows as Company[]) : []);
          })
          .catch(() => {
            if (!cancelled) setFetchedCompanies([]);
          }),
      );
    }

    if (!pipelinesProp) {
      tasks.push(
        fetch("/api/pipelines", { credentials: "include" })
          .then((r) => (r.ok ? r.json() : []))
          .then((rows) => {
            if (!cancelled) setFetchedPipelines(Array.isArray(rows) ? (rows as PipelineRow[]) : []);
          })
          .catch(() => {
            if (!cancelled) setFetchedPipelines([]);
          }),
      );
    }

    tasks.push(
      fetch("/api/projects", { credentials: "include" })
        .then((r) => (r.ok ? r.json() : { projects: [] }))
        .then((data: { projects?: ProjectOption[] }) => {
          if (!cancelled && Array.isArray(data.projects)) {
            setProjects(data.projects);
          }
        })
        .catch(() => undefined),
    );

    void Promise.all(tasks);
    return () => {
      cancelled = true;
    };
  }, [companiesProp, pipelinesProp]);

  // Escape key to close
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const parsedRecipients = useMemo(
    () => parseEmailAddressList({ toEmail: toInput, ccEmail: ccInput }),
    [toInput, ccInput],
  );

  // Build flat contact directory with company info
  const allContacts = useMemo(() => {
    const rows: Array<{
      contactId: string;
      name: string;
      email: string;
      companyId: string;
      companyName: string;
    }> = [];
    for (const company of companies) {
      for (const contact of company.contacts ?? []) {
        const email = contact.Email?.trim().toLowerCase();
        if (!email) continue;
        rows.push({
          contactId: contact.ContactID,
          name: getContactDisplayName(contact) || email,
          email,
          companyId: company.CompanyID,
          companyName: company.Title,
        });
      }
    }
    return rows;
  }, [companies]);

  // Live preview of contacts & companies that will be associated
  const liveMatches = useMemo(() => {
    const emailSet = new Set(parsedRecipients.allRecipientEmails);
    const matchedContacts = allContacts.filter((c) => emailSet.has(c.email));
    const matchedCompanyMap = new Map<string, string>();
    for (const c of matchedContacts) {
      matchedCompanyMap.set(c.companyId, c.companyName);
    }
    for (const company of companies) {
      const coEmail = company.Email?.trim().toLowerCase();
      if (coEmail && emailSet.has(coEmail)) {
        matchedCompanyMap.set(company.CompanyID, company.Title);
      }
    }
    const matchedEmailSet = new Set([
      ...matchedContacts.map((c) => c.email),
      ...companies
        .map((co) => co.Email?.trim().toLowerCase() ?? "")
        .filter((addr) => addr && emailSet.has(addr)),
    ]);
    const unmatchedEmails = parsedRecipients.allRecipientEmails.filter(
      (addr) => !matchedEmailSet.has(addr),
    );
    return {
      contacts: matchedContacts,
      companies: [...matchedCompanyMap.entries()].map(([id, name]) => ({ id, name })),
      unmatchedEmails,
    };
  }, [allContacts, companies, parsedRecipients.allRecipientEmails]);

  // Map dealId -> owning company for relevance sorting and labels
  const dealCompanyMap = useMemo(() => {
    const map = new Map<string, { companyId: string; companyName: string }>();
    for (const company of companies) {
      for (const pid of company.pipelineIds ?? []) {
        map.set(pid, { companyId: company.CompanyID, companyName: company.Title });
      }
    }
    return map;
  }, [companies]);

  const presetCompanyId = preset?.companyId ?? null;

  const relevantCompanyIds = useMemo(() => {
    const ids = new Set<string>();
    if (presetCompanyId) ids.add(presetCompanyId);
    for (const co of liveMatches.companies) ids.add(co.id);
    if (linkValue.startsWith("opp:")) {
      const oppId = linkValue.slice(4);
      const owner = dealCompanyMap.get(oppId);
      if (owner) ids.add(owner.companyId);
    } else if (linkValue.startsWith("proj:")) {
      const projId = linkValue.slice(5);
      const proj = projects.find((p) => p.id === projId);
      if (proj?.linkedCompanyId) ids.add(proj.linkedCompanyId);
    }
    return ids;
  }, [presetCompanyId, liveMatches.companies, linkValue, dealCompanyMap, projects]);

  // Suggestions for quick-add contacts (context company contacts first, or search matches)
  const contactSuggestions = useMemo(() => {
    const needle = contactSearch.trim().toLowerCase();
    const alreadyAdded = new Set(parsedRecipients.allRecipientEmails);
    const filtered = allContacts.filter((row) => {
      if (alreadyAdded.has(row.email)) return false;
      if (needle) {
        return (
          row.name.toLowerCase().includes(needle) ||
          row.email.includes(needle) ||
          row.companyName.toLowerCase().includes(needle)
        );
      }
      return relevantCompanyIds.has(row.companyId);
    });
    return filtered.slice(0, 6);
  }, [allContacts, contactSearch, parsedRecipients.allRecipientEmails, relevantCompanyIds]);

  // Sort opportunities & projects so relevant company items appear first
  const sortedPipelines = useMemo(() => {
    return [...pipelines]
      .filter((p) => p.salesStageId !== "lost")
      .sort((a, b) => {
        const aCo = dealCompanyMap.get(a.id)?.companyId;
        const bCo = dealCompanyMap.get(b.id)?.companyId;
        const aRel = aCo && relevantCompanyIds.has(aCo) ? 0 : 1;
        const bRel = bCo && relevantCompanyIds.has(bCo) ? 0 : 1;
        if (aRel !== bRel) return aRel - bRel;
        return a.assetName.localeCompare(b.assetName);
      });
  }, [pipelines, dealCompanyMap, relevantCompanyIds]);

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      const aRel = a.linkedCompanyId && relevantCompanyIds.has(a.linkedCompanyId) ? 0 : 1;
      const bRel = b.linkedCompanyId && relevantCompanyIds.has(b.linkedCompanyId) ? 0 : 1;
      if (aRel !== bRel) return aRel - bRel;
      return a.name.localeCompare(b.name);
    });
  }, [projects, relevantCompanyIds]);

  const selectedOppId = linkValue.startsWith("opp:") ? linkValue.slice(4) : undefined;
  const selectedProjectId = linkValue.startsWith("proj:") ? linkValue.slice(5) : undefined;

  // Derive cross-linked counterpart for transparent preview
  const linkedSummaryLabel = useMemo(() => {
    if (selectedOppId) {
      const opp = pipelines.find((p) => p.id === selectedOppId);
      const linkedProj = projects.find(
        (p) =>
          p.linkedDealId === selectedOppId ||
          (opp?.code && p.linkedDealId === opp.code),
      );
      const base = opp ? `Opportunity: ${opp.assetName}` : `Opportunity: ${selectedOppId}`;
      return linkedProj ? `${base} + Project: ${linkedProj.name}` : base;
    }
    if (selectedProjectId) {
      const proj = projects.find((p) => p.id === selectedProjectId);
      const linkedOpp = proj?.linkedDealId
        ? pipelines.find(
            (p) => p.id === proj.linkedDealId || p.code === proj.linkedDealId,
          )
        : undefined;
      const base = proj ? `Project: ${proj.name}` : `Project: ${selectedProjectId}`;
      return linkedOpp ? `${base} + Opportunity: ${linkedOpp.assetName}` : base;
    }
    return null;
  }, [selectedOppId, selectedProjectId, pipelines, projects]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (parsedRecipients.toEmails.length === 0) {
      setError("Enter at least one valid recipient email address.");
      return;
    }
    const cleanSubject = subject.trim();
    if (!cleanSubject) {
      setError("Enter a subject line.");
      return;
    }

    setBusy(true);
    try {
      const response = await openOutlookDraft(
        {
          toEmail: parsedRecipients.toEmails.join(","),
          toEmails: parsedRecipients.toEmails,
          ccEmails: parsedRecipients.ccEmails,
          subject: cleanSubject,
          bodyHtml: plainTextToHtml(body),
          opportunityId: selectedOppId,
          projectId: selectedProjectId,
          companyId: preset?.companyId ?? undefined,
          contactId: preset?.contactId ?? undefined,
          conversationId: preset?.conversationId ?? undefined,
        },
        role,
      );
      onCreated?.(response);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create mail.");
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-carbon-blue/45 px-4 py-10 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="smartcrm-compose-mail-title"
        className="w-full max-w-xl border border-carbon-blue/15 bg-white shadow-xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-carbon-blue/10 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Mail className="size-4 text-upcycle-orange" strokeWidth={2} aria-hidden />
            <h2
              id="smartcrm-compose-mail-title"
              className="text-[15px] font-semibold text-carbon-blue"
            >
              New mail
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="p-1 text-carbon-blue/50 hover:text-carbon-blue disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </header>

        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-3.5 px-5 py-4">
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="smartcrm-mail-to"
                className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65"
              >
                To
              </label>
              {!showCc ? (
                <button
                  type="button"
                  onClick={() => setShowCc(true)}
                  className="text-[11px] font-semibold text-carbon-blue/55 hover:text-upcycle-orange"
                >
                  + Add CC
                </button>
              ) : null}
            </div>
            <input
              ref={toRef}
              id="smartcrm-mail-to"
              type="text"
              value={toInput}
              onChange={(event) => setToInput(event.target.value)}
              placeholder="name@company.com (separate multiple with commas)"
              className="mt-1 w-full border border-carbon-blue/15 bg-white px-2.5 py-2 text-[13px] text-carbon-blue focus:border-upcycle-orange focus:outline-none"
            />
          </div>

          {showCc ? (
            <div>
              <label
                htmlFor="smartcrm-mail-cc"
                className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65"
              >
                CC
              </label>
              <input
                id="smartcrm-mail-cc"
                type="text"
                value={ccInput}
                onChange={(event) => setCcInput(event.target.value)}
                placeholder="colleague@company.com, partner@company.com"
                className="mt-1 w-full border border-carbon-blue/15 bg-white px-2.5 py-2 text-[13px] text-carbon-blue focus:border-upcycle-orange focus:outline-none"
              />
            </div>
          ) : null}

          <div>
            <input
              type="text"
              value={contactSearch}
              onChange={(event) => setContactSearch(event.target.value)}
              placeholder="Find SmartCRM contact to add…"
              className="w-full border border-carbon-blue/10 bg-carbon-blue/[0.02] px-2.5 py-1.5 text-[12px] text-carbon-blue placeholder:text-carbon-blue/45 focus:border-upcycle-orange focus:bg-white focus:outline-none"
            />
            {contactSuggestions.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {contactSuggestions.map((row) => (
                  <button
                    key={`${row.contactId}-${row.email}`}
                    type="button"
                    onClick={() => {
                      setToInput((current) => appendEmailAddress(current, row.email));
                      setContactSearch("");
                    }}
                    className="inline-flex items-center gap-1 border border-carbon-blue/12 bg-white px-2 py-0.5 text-[11px] font-medium text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
                    title={`Add ${row.email} (${row.companyName})`}
                  >
                    <span>+ {row.name}</span>
                    <span className="text-carbon-blue/45">· {row.companyName}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="smartcrm-mail-link"
              className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65"
            >
              Link to Opportunity or Project
            </label>
            <select
              id="smartcrm-mail-link"
              value={linkValue}
              onChange={(event) => setLinkValue(event.target.value)}
              className="mt-1 w-full border border-carbon-blue/15 bg-white px-2.5 py-2 text-[13px] text-carbon-blue focus:border-upcycle-orange focus:outline-none"
            >
              <option value="">None (log on Company &amp; Contact only)</option>
              {sortedPipelines.length > 0 ? (
                <optgroup label="Opportunities">
                  {sortedPipelines.map((deal) => {
                    const companyName = dealCompanyMap.get(deal.id)?.companyName;
                    return (
                      <option key={deal.id} value={`opp:${deal.id}`}>
                        {deal.assetName}
                        {companyName ? ` · ${companyName}` : ""}
                      </option>
                    );
                  })}
                </optgroup>
              ) : null}
              {sortedProjects.length > 0 ? (
                <optgroup label="Projects">
                  {sortedProjects.map((project) => (
                    <option key={project.id} value={`proj:${project.id}`}>
                      {project.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </div>

          <div>
            <label
              htmlFor="smartcrm-mail-subject"
              className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65"
            >
              Subject
            </label>
            <input
              id="smartcrm-mail-subject"
              type="text"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="Subject"
              className="mt-1 w-full border border-carbon-blue/15 bg-white px-2.5 py-2 text-[13px] text-carbon-blue focus:border-upcycle-orange focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="smartcrm-mail-body"
              className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65"
            >
              Message (optional — you can finish writing in Outlook)
            </label>
            <textarea
              id="smartcrm-mail-body"
              rows={4}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Write a brief opening or leave blank to compose in Outlook…"
              className="mt-1 w-full border border-carbon-blue/15 bg-white px-2.5 py-2 text-[13px] text-carbon-blue focus:border-upcycle-orange focus:outline-none"
            />
          </div>

          {/* Transparent logging preview — shows every record that receives this mail */}
          <div className="border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-2.5 text-[12px]">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Automatically logged &amp; stored on
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {linkedSummaryLabel ? (
                <span className="border border-upcycle-orange/35 bg-upcycle-orange/10 px-2 py-0.5 text-[11px] font-semibold text-upcycle-orange">
                  {linkedSummaryLabel}
                </span>
              ) : null}
              {liveMatches.companies.map((co) => (
                <span
                  key={co.id}
                  className="border border-carbon-blue/15 bg-white px-2 py-0.5 text-[11px] font-medium text-carbon-blue"
                >
                  Company: {co.name}
                </span>
              ))}
              {liveMatches.contacts.map((ct) => (
                <span
                  key={ct.contactId}
                  className="border border-emerald-600/25 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                >
                  Contact: {ct.name}
                </span>
              ))}
              {!linkedSummaryLabel &&
              liveMatches.companies.length === 0 &&
              liveMatches.contacts.length === 0 ? (
                <span className="text-[11px] text-carbon-blue/50">
                  Add recipient(s) or choose an opportunity/project above.
                </span>
              ) : null}
            </div>
            {liveMatches.unmatchedEmails.length > 0 ? (
              <p className="mt-1.5 text-[11px] text-carbon-blue/55">
                Not yet in Contact Registry: {liveMatches.unmatchedEmails.join(", ")} (still stored in recipient log).
              </p>
            ) : null}
          </div>

          {error ? (
            <p className="text-[12px] font-medium text-thermal-red">{error}</p>
          ) : null}

          <footer className="flex items-center justify-end gap-2 border-t border-carbon-blue/10 pt-3">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="border border-carbon-blue/15 bg-white px-3.5 py-2 text-[12px] font-semibold text-carbon-blue/70 hover:text-carbon-blue disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || parsedRecipients.toEmails.length === 0 || !subject.trim()}
              className="inline-flex items-center gap-1.5 border border-upcycle-orange bg-upcycle-orange px-4 py-2 text-[12px] font-semibold text-white hover:brightness-105 disabled:opacity-50"
            >
              <Mail className="size-3.5" aria-hidden />
              {busy ? "Logging & opening Outlook…" : "Create & open in Outlook"}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
