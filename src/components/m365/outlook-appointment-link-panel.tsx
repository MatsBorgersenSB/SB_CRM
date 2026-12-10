"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Link2,
  RefreshCw,
  ShieldAlert,
  Tag,
  Unlink,
  UserPlus,
} from "lucide-react";
import { buildSmartCrmUrl } from "@/lib/m365/outlook-context";
import { openOutlookSignInDialog } from "@/components/m365/outlook-auth-gate";
import type {
  InspectCompanyOption,
  InspectMatchedContact,
  InspectOpportunityOption,
  InspectOutlookEventResult,
  InspectProjectOption,
  InspectUnmatchedAttendee,
} from "@/lib/calendar-linking-service";

const ENABLE_CALENDAR_LINKING_UI =
  process.env.NEXT_PUBLIC_ENABLE_CALENDAR_LINKING_UI !== "false";

type SimpleCompanyOption = {
  CompanyID: string;
  Title: string;
};

type ActiveDrawer = null | "tags" | { type: "create-contact"; attendee: InspectUnmatchedAttendee };

type Props = {
  eventId: string | null;
  outlookHost?: string | null;
  isUnsavedDraft?: boolean;
  onLinkedChange?: () => void;
  onRetryContext?: () => void;
};

export function OutlookAppointmentLinkPanel({
  eventId,
  outlookHost,
  isUnsavedDraft,
  onLinkedChange,
  onRetryContext,
}: Props) {
  const [inspect, setInspect] = useState<InspectOutlookEventResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Confidential explicit opt-in checkbox
  const [confirmConfidential, setConfirmConfidential] = useState(false);

  // Single-open drawer state
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);

  // Tags drawer selections
  const [selectedCompanyIds, setSelectedCompanyIds] = useState<string[]>([]);
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [allCompanies, setAllCompanies] = useState<SimpleCompanyOption[]>([]);
  const [companySearch, setCompanySearch] = useState("");

  // Create Contact approval drawer state
  const [newContactFirstName, setNewContactFirstName] = useState("");
  const [newContactLastName, setNewContactLastName] = useState("");
  const [newContactJobTitle, setNewContactJobTitle] = useState("");
  const [newContactCompanyId, setNewContactCompanyId] = useState("");
  const [creatingContact, setCreatingContact] = useState(false);

  const loadInspection = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ eventId });
      if (outlookHost) qs.set("outlookHost", outlookHost);
      const res = await fetch(`/api/calendar/links/inspect?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as InspectOutlookEventResult;
      setInspect(data);

      if (data.status === "ok") {
        setSelectedCompanyIds(data.explicitCompanies.map((c) => c.companyId));
        setSelectedOpportunityId(data.linkedActivity?.Deal?.Title ?? "");
        setSelectedProjectId(data.linkedActivity?.ProjectId ?? "");
      }
    } catch {
      setError("Could not inspect this Outlook meeting.");
    } finally {
      setLoading(false);
    }
  }, [eventId, outlookHost]);

  useEffect(() => {
    if (!ENABLE_CALENDAR_LINKING_UI || !eventId || isUnsavedDraft) return;
    let active = true;
    const qs = new URLSearchParams({ eventId });
    if (outlookHost) qs.set("outlookHost", outlookHost);
    void fetch(`/api/calendar/links/inspect?${qs.toString()}`, { cache: "no-store" })
      .then(async (res) => (await res.json()) as InspectOutlookEventResult)
      .then((data) => {
        if (!active) return;
        setInspect(data);
        if (data.status === "ok") {
          setSelectedCompanyIds(data.explicitCompanies.map((c) => c.companyId));
          setSelectedOpportunityId(data.linkedActivity?.Deal?.Title ?? "");
          setSelectedProjectId(data.linkedActivity?.ProjectId ?? "");
        }
      })
      .catch(() => {
        if (active) setError("Could not inspect this Outlook meeting.");
      });
    return () => {
      active = false;
    };
  }, [eventId, isUnsavedDraft, outlookHost]);

  const ensureCompaniesLoaded = useCallback(async () => {
    if (allCompanies.length > 0) return;
    try {
      const res = await fetch("/api/companies", { cache: "no-store" });
      if (!res.ok) return;
      const rows = (await res.json()) as Array<{ CompanyID: string; Title: string }>;
      if (Array.isArray(rows)) {
        setAllCompanies(
          rows
            .filter((r) => r.CompanyID && r.Title)
            .sort((a, b) => a.Title.localeCompare(b.Title)),
        );
      }
    } catch {
      // ignore
    }
  }, [allCompanies.length]);

  if (!ENABLE_CALENDAR_LINKING_UI) return null;

  if (isUnsavedDraft || !eventId) {
    return (
      <div className="border-b border-carbon-blue/10 bg-carbon-blue/[0.02] px-4 py-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-upcycle-orange">
          SmartCRM Calendar
        </p>
        <p className="mt-1 text-[12px] leading-snug text-carbon-blue/70">
          Save or send this meeting in Outlook first, then link it to SmartCRM.
        </p>
        {onRetryContext ? (
          <button
            type="button"
            onClick={onRetryContext}
            className="mt-2 inline-flex items-center gap-1.5 border border-carbon-blue/20 bg-white px-2.5 py-1 text-[11px] font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
          >
            <RefreshCw className="h-3 w-3" />
            Check again
          </button>
        ) : null}
      </div>
    );
  }

  if (loading && !inspect) {
    return (
      <div className="border-b border-carbon-blue/10 bg-white px-4 py-3">
        <p className="text-[11px] text-carbon-blue/55">Checking SmartCRM calendar link…</p>
      </div>
    );
  }

  if (!inspect) {
    if (!error) return null;
    return (
      <div className="border-b border-carbon-blue/10 bg-red-50/60 px-4 py-3">
        <p className="text-[11px] font-semibold text-red-900">
          Could not check SmartCRM calendar link
        </p>
        <p className="mt-0.5 text-[11px] text-red-800">{error}</p>
        <div className="mt-2">
          <button
            type="button"
            onClick={() => void loadInspection()}
            className="inline-flex items-center gap-1 border border-carbon-blue/20 bg-white px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue hover:border-upcycle-orange"
          >
            <RefreshCw className="h-3 w-3" />
            Check again
          </button>
        </div>
      </div>
    );
  }

  if (inspect.status === "blocked_private") {
    return (
      <div className="border-b border-carbon-blue/10 bg-carbon-blue/[0.03] px-4 py-3">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-carbon-blue/50" />
          <div>
            <p className="text-[11px] font-semibold text-carbon-blue">Private meeting</p>
            <p className="mt-0.5 text-[11px] leading-snug text-carbon-blue/60">
              {inspect.reason}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (inspect.status === "blocked_series_master") {
    return (
      <div className="border-b border-carbon-blue/10 bg-amber-50/70 px-4 py-3">
        <p className="text-[11px] font-semibold text-amber-900">Recurring series</p>
        <p className="mt-0.5 text-[11px] leading-snug text-amber-800">{inspect.reason}</p>
      </div>
    );
  }

  if (inspect.status === "error") {
    const errorCode = inspect.code as string;
    const needsAuth =
      errorCode === "reconsent_required" || errorCode === "m365_not_connected";
    const reconnectHref = buildSmartCrmUrl(
      inspect.reconsentUrl || "/api/auth/m365/login?prompt=consent",
    );
    const errorHeading =
      needsAuth || errorCode === "unauthorized"
        ? "Calendar connection needed"
        : errorCode === "event_not_found"
          ? "Meeting not found in Outlook"
          : "Could not check SmartCRM calendar link";
    return (
      <div className="border-b border-carbon-blue/10 bg-red-50/60 px-4 py-3">
        <p className="text-[11px] font-semibold text-red-900">{errorHeading}</p>
        <p className="mt-0.5 text-[11px] text-red-800">{inspect.message}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {needsAuth ? (
            <a
              href={reconnectHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 border border-upcycle-orange bg-upcycle-orange px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white hover:opacity-90"
            >
              Reconnect Microsoft 365
            </a>
          ) : null}
          {errorCode === "unauthorized" ? (
            <button
              type="button"
              onClick={() => {
                void openOutlookSignInDialog(() => {
                  void loadInspection();
                });
              }}
              className="inline-flex items-center gap-1.5 border border-upcycle-orange bg-upcycle-orange px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white"
            >
              Sign in
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void loadInspection()}
            className="inline-flex items-center gap-1 border border-carbon-blue/20 bg-white px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue hover:border-upcycle-orange"
          >
            <RefreshCw className="h-3 w-3" />
            Check again
          </button>
        </div>
      </div>
    );
  }

  // status === "ok"
  const {
    event,
    alreadyLinked,
    linkedActivity,
    matchedContacts,
    unmatchedAttendees,
    derivedCompanies,
    availableOpportunities,
    availableProjects,
  } = inspect;

  const handleLink = async () => {
    if (event.requiresConfidentialConfirm && !confirmConfidential) {
      setError("Confirm sharing this Confidential meeting before linking.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/calendar/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: event.eventId,
          iCalUId: event.iCalUId,
          confirmConfidential: event.requiresConfidentialConfirm ? confirmConfidential : false,
          companyIds: selectedCompanyIds,
          opportunityId: selectedOpportunityId || null,
          projectId: selectedProjectId || null,
          outlookHost,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        mergedIntoExisting?: boolean;
      };
      if (!res.ok || !data.ok) {
        setError(data.message || "Could not link meeting to SmartCRM.");
        return;
      }
      setMessage(
        data.mergedIntoExisting
          ? "Linked to existing SmartCRM meeting."
          : "Linked to SmartCRM.",
      );
      setActiveDrawer(null);
      await loadInspection();
      onLinkedChange?.();
    } catch {
      setError("Network error while linking meeting.");
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (!linkedActivity) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/calendar/links/${encodeURIComponent(linkedActivity.ActivityID)}/refresh`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: true }),
        },
      );
      const data = (await res.json()) as {
        refreshed?: boolean;
        changedFields?: string[];
        errorMessage?: string;
      };
      if (!res.ok || data.errorMessage) {
        setError(data.errorMessage || "Could not refresh from Outlook.");
      } else if (data.changedFields && data.changedFields.length > 0) {
        setMessage(`Updated from Outlook (${data.changedFields.join(", ")}).`);
      } else {
        setMessage("Up to date with Outlook.");
      }
      await loadInspection();
    } catch {
      setError("Could not refresh from Outlook.");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    if (!linkedActivity) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/calendar/links/${encodeURIComponent(linkedActivity.ActivityID)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        setError("Could not unlink meeting.");
        return;
      }
      setMessage("Unlinked from SmartCRM (Outlook meeting kept).");
      await loadInspection();
      onLinkedChange?.();
    } catch {
      setError("Could not unlink meeting.");
    } finally {
      setBusy(false);
    }
  };

  const openCreateContactDrawer = async (attendee: InspectUnmatchedAttendee) => {
    await ensureCompaniesLoaded();
    const parts = attendee.name.trim().split(/\s+/);
    setNewContactFirstName(parts[0] || attendee.email.split("@")[0] || "");
    setNewContactLastName(parts.slice(1).join(" "));
    setNewContactJobTitle("");
    // Reality First: never infer company from free-mail domains; default to first derived company only if non-freemail or none
    setNewContactCompanyId(
      !attendee.isFreeMail && derivedCompanies.length === 1 ? derivedCompanies[0]!.companyId : "",
    );
    setActiveDrawer({ type: "create-contact", attendee });
  };

  const handleCreateContact = async (attendee: InspectUnmatchedAttendee) => {
    if (!newContactCompanyId) {
      setError("Choose a company before adding this contact to SmartCRM.");
      return;
    }
    setCreatingContact(true);
    setError(null);
    try {
      const title =
        `${newContactFirstName.trim()} ${newContactLastName.trim()}`.trim() || attendee.email;
      const res = await fetch(
        `/api/companies/${encodeURIComponent(newContactCompanyId)}/contacts`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            Title: title,
            FirstName: newContactFirstName.trim(),
            LastName: newContactLastName.trim(),
            Email: attendee.email,
            JobTitle: newContactJobTitle.trim(),
          }),
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error || "Could not create contact.");
        return;
      }
      setActiveDrawer(null);
      setMessage(`Added ${title} to SmartCRM.`);
      await loadInspection();
      onLinkedChange?.();
    } catch {
      setError("Network error while creating contact.");
    } finally {
      setCreatingContact(false);
    }
  };

  const totalCompaniesCount = new Set([
    ...derivedCompanies.map((c) => c.companyId),
    ...selectedCompanyIds,
  ]).size;

  const summaryBits: string[] = [];
  if (matchedContacts.length > 0) {
    summaryBits.push(
      `${matchedContacts.length} matched contact${matchedContacts.length === 1 ? "" : "s"}`,
    );
  }
  if (unmatchedAttendees.length > 0) {
    summaryBits.push(`${unmatchedAttendees.length} new`);
  }
  if (totalCompaniesCount > 0) {
    summaryBits.push(
      `${totalCompaniesCount} compan${totalCompaniesCount === 1 ? "y" : "ies"}`,
    );
  }

  const syncStateBadge =
    linkedActivity?.CalendarSyncState === "cancelled_in_outlook"
      ? "Cancelled in Outlook"
      : linkedActivity?.CalendarSyncState === "removed_from_outlook"
        ? "Removed in Outlook"
        : null;

  const filteredCompanies = allCompanies.filter(
    (c) =>
      !companySearch.trim() ||
      c.Title.toLowerCase().includes(companySearch.trim().toLowerCase()),
  );

  return (
    <section
      aria-label="SmartCRM Calendar Link"
      className="shrink-0 border-b border-carbon-blue/10 bg-white px-4 py-3"
    >
      {/* Element 1: Status pill */}
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] ${
            alreadyLinked ? "text-emerald-700" : "text-upcycle-orange"
          }`}
        >
          {alreadyLinked ? (
            <>
              <CalendarCheck2 className="h-3.5 w-3.5" />
              Linked · {linkedActivity?.ActivityID}
            </>
          ) : (
            <>
              <Link2 className="h-3.5 w-3.5" />
              Not linked to SmartCRM
            </>
          )}
        </span>
        {syncStateBadge ? (
          <span className="border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-amber-900">
            {syncStateBadge}
          </span>
        ) : null}
      </div>

      {/* Confidential opt-in confirmation when needed */}
      {!alreadyLinked && event.requiresConfidentialConfirm ? (
        <label className="mt-2 flex cursor-pointer items-start gap-2 border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-900">
          <input
            type="checkbox"
            checked={confirmConfidential}
            onChange={(e) => setConfirmConfidential(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Marked <strong>Confidential</strong> in Outlook — confirm sharing in SmartCRM.
          </span>
        </label>
      ) : null}

      {/* Element 2: Primary button (+ compact secondary controls) */}
      <div className="mt-2.5 flex items-center gap-2">
        {alreadyLinked && linkedActivity ? (
          <>
            <a
              href={buildSmartCrmUrl(`/activities?id=${encodeURIComponent(linkedActivity.ActivityID)}`)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex flex-1 items-center justify-center gap-1.5 border border-carbon-blue bg-carbon-blue px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white hover:opacity-90"
            >
              Open in SmartCRM
              <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={busy}
              title="Refresh schedule from Outlook"
              className="inline-flex items-center justify-center border border-carbon-blue/20 px-2 py-1.5 text-carbon-blue/70 hover:border-carbon-blue/40 hover:text-carbon-blue disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleUnlink()}
              disabled={busy}
              title="Unlink from SmartCRM (keeps Outlook meeting)"
              className="inline-flex items-center justify-center border border-carbon-blue/20 px-2 py-1.5 text-carbon-blue/70 hover:border-red-300 hover:text-red-700 disabled:opacity-50"
            >
              <Unlink className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void handleLink()}
            disabled={busy || (event.requiresConfidentialConfirm && !confirmConfidential)}
            className="inline-flex w-full items-center justify-center gap-1.5 border border-upcycle-orange bg-upcycle-orange px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Linking…" : "Link to SmartCRM"}
          </button>
        )}
      </div>

      {/* Element 3: Compact one-line summary + Tags toggle */}
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-carbon-blue/65">
        <span className="truncate">
          {summaryBits.length > 0 ? summaryBits.join(" · ") : "No external attendees matched"}
        </span>
        <button
          type="button"
          onClick={() => {
            if (activeDrawer === "tags") {
              setActiveDrawer(null);
            } else {
              void ensureCompaniesLoaded();
              setActiveDrawer("tags");
            }
          }}
          className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/60 hover:text-upcycle-orange"
        >
          <Tag className="h-3 w-3" />
          Tags
          {activeDrawer === "tags" ? (
            <ChevronUp className="h-3 w-3" />
          ) : (
            <ChevronDown className="h-3 w-3" />
          )}
        </button>
      </div>

      {/* Inline unmatched attendees quick approval triggers */}
      {unmatchedAttendees.length > 0 && activeDrawer === null ? (
        <div className="mt-2 space-y-1 border-t border-carbon-blue/10 pt-2">
          {unmatchedAttendees.slice(0, 3).map((att) => (
            <div
              key={att.email}
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <span className="truncate text-carbon-blue/75" title={att.email}>
                {att.name || att.email}
              </span>
              <button
                type="button"
                onClick={() => void openCreateContactDrawer(att)}
                className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-upcycle-orange hover:underline"
              >
                <UserPlus className="h-3 w-3" />
                Add contact
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Drawer A: Tags (Companies, Opportunity, Project) */}
      {activeDrawer === "tags" ? (
        <div className="mt-2.5 space-y-2.5 border-t border-carbon-blue/10 pt-2.5 text-[11px]">
          {derivedCompanies.length > 0 ? (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/55">
                Companies (via contacts)
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {derivedCompanies.map((c: InspectCompanyOption) => (
                  <span
                    key={c.companyId}
                    className="border border-carbon-blue/15 bg-carbon-blue/[0.03] px-1.5 py-0.5 text-[11px] text-carbon-blue"
                  >
                    {c.name}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/55">
              Tag additional companies
            </p>
            <input
              type="text"
              value={companySearch}
              onChange={(e) => setCompanySearch(e.target.value)}
              placeholder="Search companies…"
              className="mt-1 w-full border border-carbon-blue/20 px-2 py-1 text-[11px] text-carbon-blue focus:border-upcycle-orange focus:outline-none"
            />
            {filteredCompanies.length > 0 ? (
              <div className="mt-1 max-h-24 space-y-1 overflow-y-auto border border-carbon-blue/10 p-1.5">
                {filteredCompanies.slice(0, 15).map((comp) => {
                  const checked = selectedCompanyIds.includes(comp.CompanyID);
                  return (
                    <label
                      key={comp.CompanyID}
                      className="flex cursor-pointer items-center gap-1.5 text-[11px] text-carbon-blue"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedCompanyIds((prev) =>
                            e.target.checked
                              ? [...new Set([...prev, comp.CompanyID])]
                              : prev.filter((id) => id !== comp.CompanyID),
                          );
                        }}
                      />
                      <span className="truncate">{comp.Title}</span>
                    </label>
                  );
                })}
              </div>
            ) : null}
          </div>

          {availableOpportunities.length > 0 ? (
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/55">
                Opportunity
              </label>
              <select
                value={selectedOpportunityId}
                onChange={(e) => setSelectedOpportunityId(e.target.value)}
                className="mt-1 w-full border border-carbon-blue/20 bg-white px-2 py-1 text-[11px] text-carbon-blue"
              >
                <option value="">None</option>
                {availableOpportunities.map((opp: InspectOpportunityOption) => (
                  <option key={opp.id} value={opp.id}>
                    {opp.title} ({opp.companyName})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {availableProjects.length > 0 ? (
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/55">
                Project
              </label>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="mt-1 w-full border border-carbon-blue/20 bg-white px-2 py-1 text-[11px] text-carbon-blue"
              >
                <option value="">None</option>
                {availableProjects.map((proj: InspectProjectOption) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {alreadyLinked ? (
            <button
              type="button"
              onClick={() => void handleLink()}
              disabled={busy}
              className="w-full border border-upcycle-orange bg-upcycle-orange px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-white disabled:opacity-50"
            >
              {busy ? "Saving tags…" : "Save tags"}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Drawer B: Explicit Create Contact Approval Drawer */}
      {activeDrawer && typeof activeDrawer === "object" && activeDrawer.type === "create-contact" ? (
        <div className="mt-2.5 space-y-2 border-t border-carbon-blue/10 pt-2.5 text-[11px]">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-upcycle-orange">
              Add contact to SmartCRM
            </p>
            <button
              type="button"
              onClick={() => setActiveDrawer(null)}
              className="text-[10px] text-carbon-blue/50 hover:text-carbon-blue"
            >
              Cancel
            </button>
          </div>
          <p className="text-[11px] text-carbon-blue/65">{activeDrawer.attendee.email}</p>
          {activeDrawer.attendee.isFreeMail ? (
            <p className="text-[10px] text-amber-800">
              Personal email domain — choose the right company explicitly.
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              value={newContactFirstName}
              onChange={(e) => setNewContactFirstName(e.target.value)}
              placeholder="First name"
              className="border border-carbon-blue/20 px-2 py-1 text-[11px]"
            />
            <input
              type="text"
              value={newContactLastName}
              onChange={(e) => setNewContactLastName(e.target.value)}
              placeholder="Last name"
              className="border border-carbon-blue/20 px-2 py-1 text-[11px]"
            />
          </div>
          <input
            type="text"
            value={newContactJobTitle}
            onChange={(e) => setNewContactJobTitle(e.target.value)}
            placeholder="Job title (optional)"
            className="w-full border border-carbon-blue/20 px-2 py-1 text-[11px]"
          />
          <select
            value={newContactCompanyId}
            onChange={(e) => setNewContactCompanyId(e.target.value)}
            className="w-full border border-carbon-blue/20 bg-white px-2 py-1 text-[11px]"
          >
            <option value="">Select company…</option>
            {allCompanies.map((c) => (
              <option key={c.CompanyID} value={c.CompanyID}>
                {c.Title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleCreateContact(activeDrawer.attendee)}
            disabled={creatingContact || !newContactCompanyId}
            className="w-full border border-upcycle-orange bg-upcycle-orange px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-white disabled:opacity-50"
          >
            {creatingContact ? "Adding…" : "Approve & add contact"}
          </button>
        </div>
      ) : null}

      {/* Matched contacts compact chips when already linked and no drawer open */}
      {matchedContacts.length > 0 && activeDrawer === null ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {matchedContacts.slice(0, 4).map((c: InspectMatchedContact) => (
            <span
              key={c.contactId}
              className="border border-carbon-blue/10 bg-carbon-blue/[0.02] px-1.5 py-0.5 text-[10px] text-carbon-blue/80"
              title={c.companyName ? `${c.fullName} · ${c.companyName}` : c.fullName}
            >
              {c.fullName}
            </span>
          ))}
          {matchedContacts.length > 4 ? (
            <span className="px-1 py-0.5 text-[10px] text-carbon-blue/50">
              +{matchedContacts.length - 4}
            </span>
          ) : null}
        </div>
      ) : null}

      {message ? <p className="mt-2 text-[11px] font-medium text-emerald-700">{message}</p> : null}
      {error ? <p className="mt-2 text-[11px] font-medium text-red-700">{error}</p> : null}
    </section>
  );
}
