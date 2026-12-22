"use client";

import { useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/auth-context";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import { canUploadSmartDocs } from "@/lib/permissions";
import {
  appendSourceFinding,
  applySourceFindingDecision,
  createSourceFinding,
  extractFirstUrl,
  previewFromNote,
  type SourceFinding,
  type SourceFindingClaim,
  type SourceFindingDecision,
  type SourceFindingPreview,
} from "@/lib/source-findings";
import type { UnderstandingFieldId } from "@/types/opportunity-understanding";

export function AddFindingPanel({
  targetLabel,
  findings,
  onFindingsChange,
  documentCount = 0,
  onReadDocuments,
  mode = "default",
  companyId,
  knownFieldIds,
}: {
  /** e.g. "this opportunity" / "this company" */
  targetLabel: string;
  findings: SourceFinding[];
  onFindingsChange: (next: SourceFinding[]) => Promise<void>;
  documentCount?: number;
  onReadDocuments?: () => Promise<SourceFinding[]>;
  /** Competitor 360 — one Collect CTA, high-value facts only. */
  mode?: "default" | "competitor";
  companyId?: string;
  /** Understanding fields already answered — do not ask to validate these again. */
  knownFieldIds?: readonly UnderstandingFieldId[];
}) {
  const { user } = useAuth();
  const canAdd = canUploadSmartDocs(user.role) || user.role === "admin";
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [promotedMap, setPromotedMap] = useState<Record<string, string>>({});
  const [collecting, setCollecting] = useState(false);
  const [readingDocs, setReadingDocs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [claimBusy, setClaimBusy] = useState<string | null>(null);
  const promoteToMarketFact = async (
    finding: SourceFinding,
    claim: SourceFindingClaim,
  ) => {
    setPromotingId(claim.id);
    setError(null);
    try {
      const response = await fetch("/api/market-facts/inbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [AUTH_ROLE_HEADER]: user.role,
        },
        body: JSON.stringify({
          title:
            claim.statement.length > 90
              ? `${claim.statement.slice(0, 87).trimEnd()}…`
              : claim.statement,
          placeId: "europe",
          statement: claim.statement,
          offerLine:
            claim.impact?.trim() ||
            `Observed on ${targetLabel} — confirm applicability before quoting broadly.`,
          source: finding.title || `Finding on ${targetLabel}`,
          sourceUrl: finding.url ?? null,
          originKind: "finding",
          originRefId: claim.id,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        createdId?: string;
        error?: string;
      } | null;
      if (!response.ok || !payload?.createdId) {
        throw new Error(payload?.error || "Could not send to Market Intelligence inbox");
      }
      setPromotedMap((prev) => ({ ...prev, [claim.id]: payload.createdId! }));
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not send to Market Intelligence inbox",
      );
    } finally {
      setPromotingId(null);
    }
  };

  const isCompetitor = mode === "competitor";

  const collectCompetitor = async () => {
    if (!companyId || busy || readingDocs || collecting) return;
    setCollecting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/companies/${encodeURIComponent(companyId)}/competitor-brief`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [AUTH_ROLE_HEADER]: user.role,
          },
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        finding?: SourceFinding;
        error?: string;
      } | null;
      if (!response.ok || !payload?.finding) {
        throw new Error(payload?.error || "Could not collect competitor knowledge");
      }
      await onFindingsChange(appendSourceFinding(findings, payload.finding));
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not collect competitor knowledge",
      );
    } finally {
      setCollecting(false);
    }
  };

  const add = async () => {
    const raw = draft.trim();
    if (!raw || busy || collecting) return;
    setBusy(true);
    setError(null);
    try {
      const url = extractFirstUrl(raw);
      const leftover = url ? raw.replace(url, "").trim() : raw;
      let preview: SourceFindingPreview;
      if (url) {
        const response = await fetch("/api/findings/read", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [AUTH_ROLE_HEADER]: user.role,
          },
          body: JSON.stringify({ url }),
        });
        const payload = (await response.json().catch(() => null)) as
          | (SourceFindingPreview & { error?: string })
          | null;
        if (!response.ok) {
          throw new Error(payload?.error || "Could not read that URL");
        }
        preview = {
          title: payload?.title?.trim() || hostname(url),
          claims: Array.isArray(payload?.claims) ? payload.claims : [],
        };
        if (leftover) {
          preview.claims = [
            ...preview.claims,
            ...previewFromNote(leftover).claims.map((claim) => ({
              ...claim,
              id: "your-note",
            })),
          ];
        }
      } else {
        preview = previewFromNote(raw);
      }

      const finding = createSourceFinding({
        title: preview.title,
        url: url ?? undefined,
        note: leftover || (!url ? raw : undefined),
        kind: url ? "url" : "note",
        claims: preview.claims,
      });
      const next = appendSourceFinding(findings, finding, knownFieldIds);
      await onFindingsChange(next);
      setDraft("");
      if (url && pendingClaimCount(next) <= pendingClaimCount(findings)) {
        setNotice(`Already on ${targetLabel}. Nothing new to validate.`);
      } else {
        setNotice(null);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add finding");
    } finally {
      setBusy(false);
    }
  };

  const readDocuments = async () => {
    if (!onReadDocuments || readingDocs || busy) return;
    setReadingDocs(true);
    setError(null);
    try {
      const proposed = await onReadDocuments();
      if (proposed.length === 0) {
        setError(
          "Documents are filed, but SmartAssist could not read their content. Paste the key facts below.",
        );
        return;
      }
      let next = findings;
      for (const finding of proposed) {
        next = appendSourceFinding(next, finding, knownFieldIds);
      }
      await onFindingsChange(next);
      if (pendingClaimCount(next) <= pendingClaimCount(findings)) {
        setNotice(`Already on ${targetLabel}. Nothing new to validate.`);
      } else {
        setNotice(null);
      }
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not read attached documents",
      );
    } finally {
      setReadingDocs(false);
    }
  };

  const decide = async (
    findingId: string,
    claim: SourceFindingClaim,
    decision: SourceFindingDecision,
  ) => {
    setClaimBusy(claim.id);
    setError(null);
    const next = applySourceFindingDecision(
      findings,
      findingId,
      claim.id,
      decision,
      claim.statement,
    );
    try {
      await onFindingsChange(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save");
    } finally {
      setClaimBusy(null);
    }
  };

  return (
    <section
      id="add-finding"
      aria-labelledby="add-finding-title"
      className="rounded-lg border-2 border-upcycle-orange/55 bg-upcycle-orange/[0.06] px-4 py-4 shadow-sm dark:bg-upcycle-orange/10"
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-upcycle-orange">
        {isCompetitor ? "Internal only" : "Add knowledge here"}
      </p>
      <h2
        id="add-finding-title"
        className="mt-1 text-[18px] font-semibold tracking-tight text-carbon-blue"
      >
        {isCompetitor ? "What we know about this competitor" : "Add a finding"}
      </h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-carbon-blue/70">
        {isCompetitor ? (
          <>
            This stays inside Standard Bio. Collect what they sell, which feedstock they
            serve, where they overlap our live deals, and what changed. You confirm. We
            never invent an opportunity.
          </>
        ) : (
          <>
            Paste a public URL or write what you learned. This is the place findings go on{" "}
            <span className="font-semibold text-carbon-blue">{targetLabel}</span>. SmartAssist
            proposes facts. You confirm. Nothing is invented.
          </>
        )}
      </p>

      {canAdd ? (
        <div className="mt-3">
          {isCompetitor && companyId ? (
            <button
              type="button"
              onClick={() => void collectCompetitor()}
              disabled={busy || readingDocs || collecting}
              className="inline-flex rounded-md bg-upcycle-orange px-4 py-2.5 text-[14px] font-semibold text-white transition-colors hover:bg-upcycle-orange/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {collecting ? "Collecting…" : "Collect competitor knowledge"}
            </button>
          ) : null}
          <label htmlFor="finding-input" className="sr-only">
            {isCompetitor
              ? "Paste a product page or write one fact we already know"
              : "Paste a URL or write a finding"}
          </label>
          <textarea
            id="finding-input"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (notice) setNotice(null);
            }}
            rows={isCompetitor ? 2 : 3}
            placeholder={
              isCompetitor
                ? "Or paste a product / reference page, or write one fact we already know internally"
                : "Paste a URL here, or write what you know — e.g. https://byggeprosjekter.bygg.no/…"
            }
            className={`w-full resize-y rounded-md border border-upcycle-orange/35 bg-white px-3 py-2.5 text-[14px] text-carbon-blue shadow-inner outline-none ring-upcycle-orange/30 placeholder:text-carbon-blue/50 focus:border-upcycle-orange focus:ring-2 ${isCompetitor ? "mt-3" : ""}`}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void add();
              }
            }}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void add()}
              disabled={busy || readingDocs || collecting || !draft.trim()}
              className={
                isCompetitor
                  ? "inline-flex rounded-md border border-upcycle-orange/40 bg-white px-3.5 py-2 text-[13px] font-semibold text-upcycle-orange transition-colors hover:bg-upcycle-orange/10 disabled:cursor-not-allowed disabled:opacity-50"
                  : "inline-flex rounded-md bg-upcycle-orange px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-upcycle-orange/90 disabled:cursor-not-allowed disabled:opacity-50"
              }
            >
              {busy && draft.trim()
                ? "Reading…"
                : isCompetitor
                  ? "Add to our knowledge"
                  : `Add to ${targetLabel}`}
            </button>
            {onReadDocuments ? (
              <button
                type="button"
                onClick={() => void readDocuments()}
                disabled={busy || readingDocs || collecting}
                className="inline-flex rounded-md border border-upcycle-orange/40 bg-white px-3.5 py-2 text-[13px] font-semibold text-upcycle-orange transition-colors hover:bg-upcycle-orange/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {readingDocs
                  ? "Reading sources…"
                  : documentCount > 0
                    ? `Read ${documentCount} document${documentCount === 1 ? "" : "s"}, pictures & correspondence`
                    : `Read documents, pictures & correspondence on ${targetLabel}`}
              </button>
            ) : null}
            <span className="text-[13px] text-carbon-blue/50">
              {isCompetitor
                ? "Confirm what we know · skip slogans"
                : "Ctrl+Enter to add · Confirm each new fact"}
            </span>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-carbon-blue/60">
          You can read findings here. A commercial or engineering user adds them.
        </p>
      )}

      {error ? (
        <p className="mt-2 text-[13px] font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mt-2 text-[13px] font-medium text-carbon-blue/70" role="status">
          {notice}
        </p>
      ) : null}

      {findings.length > 0 ? (
        <ul className="mt-4 space-y-3">
          {findings.map((finding) => (
            <li
              key={finding.id}
              className="rounded-md border border-carbon-blue/10 bg-white px-3 py-3 dark:bg-slate-950"
            >
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
                {finding.kind === "document"
                  ? "From the document"
                  : finding.kind === "image"
                    ? "From the picture / drawing"
                    : finding.kind === "email"
                      ? "From client & subsupplier correspondence"
                      : finding.kind === "activity"
                        ? "From meeting & site visit"
                        : finding.kind === "note"
                          ? "From you"
                          : finding.kind === "competitor"
                            ? "Internal knowledge"
                            : "From the market"}
              </p>
              <p className="mt-1 text-[14px] font-semibold text-carbon-blue">
                {finding.title}
              </p>
              {finding.url ? (
                <a
                  href={finding.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-block break-all text-[13px] font-medium text-upcycle-orange hover:underline"
                >
                  {finding.url}
                </a>
              ) : null}
              {finding.claims.filter((row) => row.decision !== "dismissed").length === 0 ? (
                <p className="mt-2 text-[13px] text-carbon-blue/55">
                  Already on {targetLabel}. Nothing new to validate.
                </p>
              ) : (
              <ul className="mt-2 space-y-2">
                {finding.claims
                  .filter((row) => row.decision !== "dismissed")
                  .map((claim, claimIndex) => (
                    <li
                      key={`${finding.id}-${claim.id}-${claimIndex}`}
                      className="border-t border-carbon-blue/8 pt-2"
                    >
                      <p className="text-[13px] leading-snug text-carbon-blue">
                        {claim.statement}
                      </p>
                      <p className="mt-0.5 text-[13px] text-carbon-blue/55">{claim.impact}</p>
                      {!claim.decision &&
                      finding.kind === "url" &&
                      claim.fieldId &&
                      knownFieldIds?.includes(claim.fieldId) ? (
                        <p className="mt-1 text-[12px] font-semibold text-carbon-blue/55">
                          Already on {targetLabel}
                        </p>
                      ) : claim.decision === "confirmed" ? (
                        <div className="mt-1 flex flex-wrap items-center gap-3">
                          <p className="text-[12px] font-semibold text-emerald-700">
                            {isCompetitor
                              ? "Confirmed as what we know"
                              : `Confirmed on ${targetLabel}`}
                          </p>
                          {promotedMap[claim.id] ? (
                            <Link
                              href={`/growth/market-intelligence#fact-${encodeURIComponent(promotedMap[claim.id])}`}
                              className="text-[12px] font-semibold text-upcycle-orange hover:underline"
                            >
                              In Market Intelligence inbox
                            </Link>
                          ) : canAdd ? (
                            <button
                              type="button"
                              disabled={promotingId === claim.id}
                              onClick={() => void promoteToMarketFact(finding, claim)}
                              className="text-[12px] font-medium text-carbon-blue/55 hover:text-upcycle-orange disabled:opacity-50"
                            >
                              {promotingId === claim.id
                                ? "Sending…"
                                : "Promote to market fact"}
                            </button>
                          ) : null}
                        </div>
                      ) : canAdd ? (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={claimBusy === claim.id}
                            onClick={() => void decide(finding.id, claim, "confirmed")}
                            className="rounded-md bg-upcycle-orange/12 px-2.5 py-1 text-[12px] font-semibold text-upcycle-orange hover:bg-upcycle-orange/18 disabled:opacity-50"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={claimBusy === claim.id}
                            onClick={() => void decide(finding.id, claim, "dismissed")}
                            className="rounded-md px-2.5 py-1 text-[12px] font-medium text-carbon-blue/55 hover:bg-carbon-blue/5 disabled:opacity-50"
                          >
                            Not this
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
              </ul>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[13px] text-carbon-blue/65">
          {isCompetitor
            ? "Nothing confirmed yet. Collect what they sell, which feedstock, and whether they overlap us — that is how we know the competition."
            : "Nothing added yet. Paste a URL or write a note — that is how this record learns."}
        </p>
      )}
    </section>
  );
}

function pendingClaimCount(findings: SourceFinding[]): number {
  return findings.reduce(
    (sum, finding) => sum + finding.claims.filter((claim) => !claim.decision).length,
    0,
  );
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Public source";
  }
}
