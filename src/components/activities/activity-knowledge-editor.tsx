"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Bot, Pencil, Save } from "lucide-react";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { ActivityProjectOption } from "@/components/activities/activity-create-wizard";
import { ActivityKnowledgeCapturePanel } from "@/components/activities/activity-knowledge-capture-panel";
import { ActivityKnowledgeSections } from "@/components/activities/activity-knowledge-sections";
import { RegionalDateInput } from "@/components/ui/regional-inputs";
import { getContactDisplayName } from "@/types/contact";
import { syncActivityUpdate } from "@/lib/sync-activity";
import {
  parseAgreedActions,
  parseMemoryLines,
} from "@/lib/relationship-memory";

type ActivityKnowledgeEditorProps = {
  activity: Activity;
  companies: Company[];
  pipelines: PipelineRow[];
  allActivities?: Activity[];
  renderReadView?: (props: { onEdit: () => void }) => ReactNode;
};

export function ActivityKnowledgeEditor({
  activity,
  companies,
  pipelines,
  allActivities: _allActivities = [],
  defaultEditing = false,
  renderReadView,
}: ActivityKnowledgeEditorProps & { defaultEditing?: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(defaultEditing);
  const [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState(activity.Summary ?? "");
  const [notes, setNotes] = useState(activity.ActivityDescription ?? "");
  const [keyDecisionsText, setKeyDecisionsText] = useState(
    (activity.KeyDecisions ?? []).join("\n"),
  );
  const [agreedActionsText, setAgreedActionsText] = useState(
    (activity.AgreedActions ?? [])
      .map((a) => (a.dueDate ? `${a.text} | ${a.dueDate}` : a.text))
      .join("\n"),
  );
  const [risksText, setRisksText] = useState((activity.Risks ?? []).join("\n"));
  const [nextAction, setNextAction] = useState(activity.NextAction ?? "");
  const [dueDate, setDueDate] = useState(activity.NextActionDate ?? "");
  const [followUp, setFollowUp] = useState(activity.ActionRequired);
  const [assessment, setAssessment] = useState(activity.SmartAssistAssessment ?? null);

  const initialCompany = companies.find((c) => c.Title === activity.Company?.Title);
  const [companyId, setCompanyId] = useState(initialCompany?.CompanyID ?? "");
  const [explicitCompanyIds, setExplicitCompanyIds] = useState<string[]>(() => {
    const initial = new Set<string>(activity.ExplicitCompanyIds ?? []);
    if (initialCompany?.CompanyID) initial.add(initialCompany.CompanyID);
    return [...initial];
  });
  const [dealId, setDealId] = useState(activity.Deal?.Title ?? "");
  const [projectId, setProjectId] = useState(activity.ProjectId?.trim() ?? "");
  const [contactId, setContactId] = useState(() => {
    if (activity.LinkedContactIds && activity.LinkedContactIds.length > 0) {
      return activity.LinkedContactIds[0]!;
    }
    const contactTitle = activity.Contact?.Title?.trim();
    if (!contactTitle) return "";
    const match = companies
      .flatMap((c) => c.contacts)
      .find((ct) => (ct.Title?.trim() || getContactDisplayName(ct)) === contactTitle);
    return match?.ContactID ?? "";
  });
  const [linkedContactIds, setLinkedContactIds] = useState<string[]>(() => {
    const ids = new Set<string>(activity.LinkedContactIds ?? []);
    for (const s of activity.Stakeholders ?? []) {
      if (s.contactId) ids.add(s.contactId);
    }
    return [...ids];
  });
  const [projects, setProjects] = useState<ActivityProjectOption[]>([]);

  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    fetch("/api/projects", { credentials: "include" })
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
  }, [editing]);

  const company = companies.find((c) => c.CompanyID === companyId);
  const deal = pipelines.find((p) => p.id === dealId);
  const contactPool = (company?.contacts.length ? company.contacts : companies.flatMap((c) => c.contacts));
  const selectedContact = companies.flatMap((c) => c.contacts).find((ct) => ct.ContactID === contactId);
  const selectedProject = projects.find((p) => p.id === projectId);

  const handleSave = async () => {
    setSaving(true);
    try {
      const resolvedProjectName = projectId
        ? selectedProject?.name?.trim() ||
          (projectId === activity.ProjectId?.trim() ? activity.ProjectName?.trim() || projectId : projectId)
        : null;
      const combinedContactIds = [...new Set([contactId, ...linkedContactIds].filter(Boolean))];
      const combinedCompanyIds = [...new Set([companyId, ...explicitCompanyIds].filter(Boolean))];
      await syncActivityUpdate(activity.ActivityID, {
        Summary: summary.trim(),
        ActivityDescription: notes.trim(),
        KeyDecisions: parseMemoryLines(keyDecisionsText),
        AgreedActions: parseAgreedActions(agreedActionsText),
        Risks: parseMemoryLines(risksText),
        NextAction: followUp ? nextAction.trim() : "",
        NextActionDate: followUp ? dueDate : "",
        ActionRequired: followUp,
        SmartAssistAssessment: assessment ?? undefined,
        Company: companyId ? ({ CompanyID: companyId } as unknown as Activity["Company"]) : null,
        Deal: dealId ? ({ DealID: dealId } as unknown as Activity["Deal"]) : null,
        Contact: contactId ? ({ ContactID: contactId } as unknown as Activity["Contact"]) : null,
        LinkedContactIds: combinedContactIds,
        ExplicitCompanyIds: combinedCompanyIds,
        ProjectId: projectId || null,
        ProjectName: resolvedProjectName,
      });
      setEditing(false);
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    if (renderReadView) {
      return renderReadView({ onEdit: () => setEditing(true) });
    }

    return (
      <div>
        <div className="mb-4 flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
            Structured knowledge object
          </p>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 rounded-md border border-carbon-blue/12 px-2.5 py-1 text-[11px] font-semibold text-carbon-blue/60 hover:bg-carbon-blue/[0.03]"
          >
            <Pencil className="size-3" strokeWidth={2} />
            Edit knowledge
          </button>
        </div>
        <ActivityKnowledgeSections activity={activity} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ActivityKnowledgeCapturePanel
        activityType={activity.ActivityType}
        subject={activity.Subject}
        company={company}
        deal={deal}
        contactName={
          selectedContact
            ? selectedContact.Title?.trim() || getContactDisplayName(selectedContact)
            : activity.Contact?.Title
        }
        existingNotes={notes}
        onApply={(state) => {
          setSummary(state.summary);
          setNotes(state.notes);
          setKeyDecisionsText(state.keyDecisionsText);
          setAgreedActionsText(state.agreedActionsText);
          setRisksText(state.risksText);
          setNextAction(state.nextAction);
          setDueDate(state.dueDate);
          setFollowUp(state.followUp);
          setAssessment(state.assessment);
        }}
      />

      <div className="dashboard-card space-y-3 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Company
            </span>
            <select
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
            >
              <option value="">None</option>
              {companies.map((c) => (
                <option key={c.CompanyID} value={c.CompanyID}>
                  {c.Title}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Opportunity
            </span>
            <select
              value={dealId}
              onChange={(e) => {
                const nextDeal = e.target.value;
                setDealId(nextDeal);
                // Also attach the opportunity's company — do not replace primary company.
                const dealCompany = companies.find((c) => c.pipelineIds.includes(nextDeal));
                if (dealCompany) {
                  if (!companyId) setCompanyId(dealCompany.CompanyID);
                  setExplicitCompanyIds((prev) =>
                    prev.includes(dealCompany.CompanyID) ? prev : [...prev, dealCompany.CompanyID],
                  );
                }
              }}
              className="mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
            >
              <option value="">None</option>
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ?? p.id} — {p.assetName}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Project
            </span>
            <select
              value={projectId}
              onChange={(e) => {
                const nextProject = e.target.value;
                setProjectId(nextProject);
                const proj = projects.find((p) => p.id === nextProject);
                if (proj?.linkedCompanyId && !companyId) setCompanyId(proj.linkedCompanyId);
                if (proj?.linkedDealId && !dealId) setDealId(proj.linkedDealId);
              }}
              className="mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
            >
              <option value="">None</option>
              {projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name && proj.name !== proj.id ? `${proj.name} (${proj.id})` : proj.id}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Primary Contact
            </span>
            <select
              value={contactId}
              onChange={(e) => {
                const next = e.target.value;
                setContactId(next);
                if (next && !linkedContactIds.includes(next)) {
                  setLinkedContactIds((prev) => [...prev, next]);
                }
              }}
              className="mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
            >
              <option value="">None</option>
              {contactPool.map((ct) => (
                <option key={ct.ContactID} value={ct.ContactID}>
                  {ct.Title?.trim() || getContactDisplayName(ct)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Multi-contact & multi-company Meeting Knowledge & Links */}
        <div className="grid gap-3 border border-carbon-blue/10 bg-carbon-blue/[0.015] p-3 sm:grid-cols-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Linked Contacts ({linkedContactIds.length})
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {linkedContactIds.map((cid) => {
                const ct = companies.flatMap((c) => c.contacts).find((x) => x.ContactID === cid);
                return (
                  <span
                    key={cid}
                    className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2 py-0.5 text-xs text-carbon-blue"
                  >
                    {ct ? ct.Title?.trim() || getContactDisplayName(ct) : cid}
                    <button
                      type="button"
                      onClick={() => {
                        setLinkedContactIds((prev) => prev.filter((id) => id !== cid));
                        if (contactId === cid) setContactId("");
                      }}
                      className="text-carbon-blue/45 hover:text-red-600"
                      aria-label="Remove linked contact"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
            <select
              value=""
              onChange={(e) => {
                const next = e.target.value;
                if (next && !linkedContactIds.includes(next)) {
                  setLinkedContactIds((prev) => [...prev, next]);
                  if (!contactId) setContactId(next);
                }
              }}
              className="mt-2 w-full border border-carbon-blue/12 bg-white px-2.5 py-1.5 text-xs text-carbon-blue"
            >
              <option value="">+ Add contact…</option>
              {companies
                .flatMap((c) => c.contacts.map((ct) => ({ ct, companyTitle: c.Title })))
                .filter(({ ct }) => !linkedContactIds.includes(ct.ContactID))
                .map(({ ct, companyTitle }) => (
                  <option key={ct.ContactID} value={ct.ContactID}>
                    {ct.Title?.trim() || getContactDisplayName(ct)} ({companyTitle})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
              Companies (Explicit + Derived)
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {explicitCompanyIds.map((compId) => {
                const comp = companies.find((c) => c.CompanyID === compId);
                return (
                  <span
                    key={compId}
                    className="inline-flex items-center gap-1 border border-carbon-blue/15 bg-white px-2 py-0.5 text-xs text-carbon-blue"
                  >
                    {comp?.Title ?? compId}
                    <button
                      type="button"
                      onClick={() => {
                        setExplicitCompanyIds((prev) => prev.filter((id) => id !== compId));
                        if (companyId === compId) setCompanyId("");
                      }}
                      className="text-carbon-blue/45 hover:text-red-600"
                      aria-label="Remove tagged company"
                    >
                      ×
                    </button>
                  </span>
                );
              })}
              {(activity.DerivedCompanyIds ?? [])
                .filter((cid) => !explicitCompanyIds.includes(cid))
                .map((cid) => {
                  const comp = companies.find((c) => c.CompanyID === cid);
                  return (
                    <span
                      key={`derived-${cid}`}
                      className="inline-flex items-center gap-1 border border-dashed border-carbon-blue/20 bg-carbon-blue/[0.03] px-2 py-0.5 text-xs text-carbon-blue/70"
                      title="Derived from linked contact or opportunity"
                    >
                      {comp?.Title ?? cid} · via contact
                    </span>
                  );
                })}
            </div>
            <select
              value=""
              onChange={(e) => {
                const next = e.target.value;
                if (next && !explicitCompanyIds.includes(next)) {
                  setExplicitCompanyIds((prev) => [...prev, next]);
                  if (!companyId) setCompanyId(next);
                }
              }}
              className="mt-2 w-full border border-carbon-blue/12 bg-white px-2.5 py-1.5 text-xs text-carbon-blue"
            >
              <option value="">+ Tag additional company…</option>
              {companies
                .filter((c) => !explicitCompanyIds.includes(c.CompanyID))
                .map((c) => (
                  <option key={c.CompanyID} value={c.CompanyID}>
                    {c.Title}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <Field label="Summary" value={summary} onChange={setSummary} />
        <Field label="What happened" value={notes} onChange={setNotes} multiline />
        <Field label="Decisions" value={keyDecisionsText} onChange={setKeyDecisionsText} multiline />
        <Field
          label="Commitments (text | due date)"
          value={agreedActionsText}
          onChange={setAgreedActionsText}
          multiline
        />
        <Field label="Risks" value={risksText} onChange={setRisksText} multiline />
        <label className="flex items-center gap-2 text-sm text-carbon-blue">
          <input
            type="checkbox"
            checked={followUp}
            onChange={(e) => setFollowUp(e.target.checked)}
            className="accent-upcycle-orange"
          />
          Follow-up required
        </label>
        {followUp ? (
          <>
            <Field label="What happens next" value={nextAction} onChange={setNextAction} />
            <Field label="Due date" value={dueDate} onChange={setDueDate} type="date" />
          </>
        ) : null}
        {assessment ? (
          <div className="rounded-md border border-upcycle-orange/20 bg-upcycle-orange/[0.03] p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-upcycle-orange">
              <Bot className="size-3" />
              SmartAssist Assessment
            </p>
            <p className="mt-1 text-xs text-carbon-blue/60">{assessment.summary}</p>
          </div>
        ) : null}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1 rounded-md bg-upcycle-orange px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
        >
          <Save className="size-3.5" />
          {saving ? "Saving…" : "Save knowledge"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="rounded-md border border-carbon-blue/12 px-3 py-1.5 text-[12px] font-semibold text-carbon-blue/55"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  multiline = false,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
        {label}
      </span>
      {multiline ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          className="mt-1 w-full resize-none border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
        />
      ) : type === "date" ? (
        <RegionalDateInput
          value={value}
          onValueChange={onChange}
          className="mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
        />
      ) : (
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40"
        />
      )}
    </label>
  );
}
