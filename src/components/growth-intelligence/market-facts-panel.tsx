"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/context/auth-context";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import {
  MARKET_FACT_READ_LABEL,
  MARKET_PLACE_OPTIONS,
  marketFactStaleReason,
  searchMarketFacts,
  type MarketFactDecision,
  type MarketFactPortfolioImpact,
  type MarketPlaceId,
  type ResolvedMarketFact,
} from "@/lib/market-facts";
import { canUploadSmartDocs } from "@/lib/permissions";

const ORIGIN_LABELS: Record<string, string> = {
  finding: "Promoted from finding",
  research_report: "From research report",
  watcher: "Official source watcher",
  manual: "Added manually",
};

export function MarketFactsPanel({
  initialFacts,
  impactByFactId,
}: {
  initialFacts?: ResolvedMarketFact[];
  impactByFactId?: Record<string, MarketFactPortfolioImpact>;
} = {}) {
  const { user } = useAuth();
  const canDecide = canUploadSmartDocs(user.role) || user.role === "admin";
  const [facts, setFacts] = useState<ResolvedMarketFact[] | null>(
    initialFacts ?? null,
  );
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [watchBusy, setWatchBusy] = useState(false);

  // Add sourced fact form state (collapsed by default — Michelin)
  const [addOpen, setAddOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newPlace, setNewPlace] = useState<MarketPlaceId>("europe");
  const [newStatement, setNewStatement] = useState("");
  const [newOfferLine, setNewOfferLine] = useState("");
  const [newQuestion, setNewQuestion] = useState("");
  const [newWindow, setNewWindow] = useState("");
  const [newDeadline, setNewDeadline] = useState("");
  const [newDealTerms, setNewDealTerms] = useState("");
  const [newSource, setNewSource] = useState("");
  const [newSourceUrl, setNewSourceUrl] = useState("");

  useEffect(() => {
    if (initialFacts && initialFacts.length > 0) return;
    let cancelled = false;
    void fetch("/api/market-facts")
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as {
          facts?: ResolvedMarketFact[];
          error?: string;
        } | null;
        if (!response.ok) throw new Error(payload?.error || "Could not load market facts");
        if (!cancelled) setFacts(payload?.facts ?? []);
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Could not load market facts");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialFacts]);

  const decide = async (
    factId: string,
    decision: MarketFactDecision | "pending",
  ) => {
    setBusyId(factId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/market-facts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [AUTH_ROLE_HEADER]: user.role,
        },
        body: JSON.stringify({ factId, decision }),
      });
      const payload = (await response.json().catch(() => null)) as {
        facts?: ResolvedMarketFact[];
        error?: string;
      } | null;
      if (!response.ok || !payload?.facts) {
        throw new Error(payload?.error || "Could not save");
      }
      setFacts(payload.facts);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save");
    } finally {
      setBusyId(null);
    }
  };

  const removeCustomFact = async (factId: string) => {
    setBusyId(factId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/market-facts?factId=${encodeURIComponent(factId)}`,
        {
          method: "DELETE",
          headers: { [AUTH_ROLE_HEADER]: user.role },
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        facts?: ResolvedMarketFact[];
        error?: string;
      } | null;
      if (!response.ok || !payload?.facts) {
        throw new Error(payload?.error || "Could not delete market fact");
      }
      setFacts(payload.facts);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete market fact");
    } finally {
      setBusyId(null);
    }
  };

  const submitNewFact = async (event: React.FormEvent) => {
    event.preventDefault();
    setAddBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/market-facts/inbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [AUTH_ROLE_HEADER]: user.role,
        },
        body: JSON.stringify({
          title: newTitle,
          placeId: newPlace,
          statement: newStatement,
          offerLine: newOfferLine,
          qualificationQuestion: newQuestion || null,
          windowLabel: newWindow || null,
          deadlineDate: newDeadline || null,
          dealTerms: newDealTerms,
          source: newSource,
          sourceUrl: newSourceUrl || null,
          originKind: "manual",
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        facts?: ResolvedMarketFact[];
        error?: string;
      } | null;
      if (!response.ok || !payload?.facts) {
        throw new Error(payload?.error || "Could not add market fact");
      }
      setFacts(payload.facts);
      setNewTitle("");
      setNewStatement("");
      setNewOfferLine("");
      setNewQuestion("");
      setNewWindow("");
      setNewDeadline("");
      setNewDealTerms("");
      setNewSource("");
      setNewSourceUrl("");
      setAddOpen(false);
      setNotice("Added to inbox. Confirm it when ready to propagate to deals and briefings.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add market fact");
    } finally {
      setAddBusy(false);
    }
  };

  const runWatchers = async () => {
    setWatchBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/market-facts/watch", {
        method: "POST",
        headers: { [AUTH_ROLE_HEADER]: user.role },
      });
      const payload = (await response.json().catch(() => null)) as {
        facts?: ResolvedMarketFact[];
        summary?: {
          checked: number;
          created: number;
          unchanged: number;
          irrelevant: number;
          errors: number;
        };
        error?: string;
      } | null;
      if (!response.ok || !payload?.facts || !payload.summary) {
        throw new Error(payload?.error || "Could not check official sources");
      }
      setFacts(payload.facts);
      const s = payload.summary;
      setNotice(
        `Checked ${s.checked} official sources: ${s.created} new in inbox, ${s.unchanged} unchanged${s.errors > 0 ? `, ${s.errors} unreachable` : ""}.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not check official sources",
      );
    } finally {
      setWatchBusy(false);
    }
  };

  const pending = (facts ?? []).filter((fact) => !fact.decision);
  const confirmed = (facts ?? []).filter((fact) => fact.decision === "confirmed");
  const dismissed = (facts ?? []).filter((fact) => fact.decision === "dismissed");
  const search = asked && facts ? searchMarketFacts(asked, facts) : null;

  return (
    <section className="dashboard-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-upcycle-orange">
            Sector market
          </p>
          <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-carbon-blue">
            Pyrolysis market intelligence
          </h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-carbon-blue/70">
            Biocarbon and recoverable process heat in the Nordics and the EU. Cards from public
            sources stay in the inbox until you confirm them.
          </p>
        </div>

        {canDecide ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={watchBusy}
              onClick={() => void runWatchers()}
              className="rounded-md border border-carbon-blue/15 bg-white px-3 py-1.5 text-[12px] font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange disabled:opacity-50"
            >
              {watchBusy ? "Checking sources…" : "Check official sources"}
            </button>
            <button
              type="button"
              onClick={() => setAddOpen((open) => !open)}
              className="rounded-md bg-upcycle-orange/12 px-3 py-1.5 text-[12px] font-semibold text-upcycle-orange hover:bg-upcycle-orange/18"
            >
              {addOpen ? "Cancel" : "+ Add sourced fact"}
            </button>
          </div>
        ) : null}
      </div>

      {addOpen && canDecide ? (
        <form
          onSubmit={(event) => void submitNewFact(event)}
          className="mt-4 space-y-3 rounded-lg border border-carbon-blue/15 bg-carbon-blue/[0.02] p-4"
        >
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
            New sourced market fact (lands in inbox)
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="text-[11px] font-semibold text-carbon-blue/70">Title *</span>
              <input
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Enova industrial biocarbon call 2027"
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-carbon-blue/70">Geography *</span>
              <select
                value={newPlace}
                onChange={(e) => setNewPlace(e.target.value as MarketPlaceId)}
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              >
                {MARKET_PLACE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-[11px] font-semibold text-carbon-blue/70">
              Verified market fact *
            </span>
            <textarea
              required
              rows={2}
              value={newStatement}
              onChange={(e) => setNewStatement(e.target.value)}
              placeholder="What was announced, decided, or measured? Stick to verifiable facts."
              className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold text-carbon-blue/70">
              Commercial implication for Standard Bio *
            </span>
            <input
              required
              value={newOfferLine}
              onChange={(e) => setNewOfferLine(e.target.value)}
              placeholder="What does this mean for how we position, qualify, or price a deal?"
              className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-semibold text-carbon-blue/70">
              Qualification question for customer (optional)
            </span>
            <input
              value={newQuestion}
              onChange={(e) => setNewQuestion(e.target.value)}
              placeholder="One sharp question reps should ask on affected deals"
              className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-[11px] font-semibold text-carbon-blue/70">
                Window label (optional)
              </span>
              <input
                value={newWindow}
                onChange={(e) => setNewWindow(e.target.value)}
                placeholder="e.g. Applications close Q2 2027"
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-carbon-blue/70">
                Deadline date (optional)
              </span>
              <input
                type="date"
                value={newDeadline}
                onChange={(e) => setNewDeadline(e.target.value)}
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-carbon-blue/70">
                Feedstock/sector filter terms (optional)
              </span>
              <input
                value={newDealTerms}
                onChange={(e) => setNewDealTerms(e.target.value)}
                placeholder="e.g. sludge, biogas, steel"
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] font-semibold text-carbon-blue/70">Source *</span>
              <input
                required
                value={newSource}
                onChange={(e) => setNewSource(e.target.value)}
                placeholder="e.g. Enova programme note, Nov 2026"
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-carbon-blue/70">
                Source URL (optional)
              </span>
              <input
                type="url"
                value={newSourceUrl}
                onChange={(e) => setNewSourceUrl(e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-md border border-carbon-blue/15 bg-white px-2.5 py-1.5 text-[13px] text-carbon-blue outline-none focus:border-upcycle-orange"
              />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="rounded-md px-3 py-1.5 text-[12px] font-medium text-carbon-blue/65 hover:bg-carbon-blue/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={addBusy}
              className="rounded-md bg-upcycle-orange px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-upcycle-orange/90 disabled:opacity-50"
            >
              {addBusy ? "Saving…" : "Save to inbox"}
            </button>
          </div>
        </form>
      ) : null}

      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setAsked(query.trim());
        }}
      >
        <label htmlFor="market-fact-ask" className="sr-only">
          Ask for market facts
        </label>
        <input
          id="market-fact-ask"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Ask for market facts — e.g. Danish biochar aid"
          className="min-w-[16rem] flex-1 rounded-md border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue outline-none ring-upcycle-orange/30 placeholder:text-carbon-blue/50 focus:border-upcycle-orange focus:ring-2"
        />
        <button
          type="submit"
          disabled={!query.trim()}
          className="rounded-md bg-upcycle-orange px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-upcycle-orange/90 disabled:opacity-50"
        >
          Ask
        </button>
      </form>

      {search ? (
        <div className="mt-3 rounded-md border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-3">
          {search.confirmed.length > 0 ? (
            <ul className="space-y-3">
              {search.confirmed.map((fact) => (
                <li key={fact.id}>
                  <FactBody fact={fact} impact={impactByFactId?.[fact.id]} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-carbon-blue/70">
              {search.pending.length > 0
                ? `${search.pending.length} matching fact${search.pending.length === 1 ? " is" : "s are"} in the inbox. Confirm ${search.pending.length === 1 ? "it" : "them"} before this answer is known.`
                : "No confirmed market fact matches that question."}
            </p>
          )}
        </div>
      ) : null}

      {notice ? (
        <p className="mt-2 rounded-md border border-emerald-600/20 bg-emerald-50/70 px-3 py-2 text-[12px] font-medium text-emerald-800">
          {notice}
        </p>
      ) : null}

      {error ? (
        <p className="mt-2 text-[13px] font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}

      <h3 className="mt-5 text-[12px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/65">
        {MARKET_FACT_READ_LABEL} — inbox ({pending.length})
      </h3>
      {facts === null ? (
        <p className="mt-2 text-[13px] text-carbon-blue/50">Loading…</p>
      ) : pending.length === 0 ? (
        <p className="mt-2 text-[13px] text-carbon-blue/50">Inbox is clear.</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {pending.map((fact) => (
            <li
              key={fact.id}
              id={`fact-${fact.id}`}
              className="border-t border-carbon-blue/8 pt-3 scroll-mt-20"
            >
              <FactBody fact={fact} impact={impactByFactId?.[fact.id]} />
              {canDecide ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyId === fact.id}
                    onClick={() => void decide(fact.id, "confirmed")}
                    className="rounded-md bg-upcycle-orange/12 px-2.5 py-1 text-[12px] font-semibold text-upcycle-orange hover:bg-upcycle-orange/18 disabled:opacity-50"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    disabled={busyId === fact.id}
                    onClick={() => void decide(fact.id, "dismissed")}
                    className="rounded-md px-2.5 py-1 text-[12px] font-medium text-carbon-blue/55 hover:bg-carbon-blue/5 disabled:opacity-50"
                  >
                    Not this
                  </button>
                  {fact.isCustom ? (
                    <button
                      type="button"
                      disabled={busyId === fact.id}
                      onClick={() => void removeCustomFact(fact.id)}
                      className="rounded-md px-2.5 py-1 text-[12px] font-medium text-red-700/75 hover:bg-red-50 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {confirmed.length > 0 ? (
        <>
          <h3 className="mt-5 text-[12px] font-semibold uppercase tracking-[0.12em] text-emerald-700">
            Confirmed — active in Deals, Meeting Briefings, Tenders &amp; Search ({confirmed.length})
          </h3>
          <ul className="mt-2 space-y-3">
            {confirmed.map((fact) => (
              <li
                key={fact.id}
                id={`fact-${fact.id}`}
                className="border-t border-carbon-blue/8 pt-3 scroll-mt-20"
              >
                <FactBody fact={fact} impact={impactByFactId?.[fact.id]} />
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <p className="text-[12px] font-semibold text-emerald-700">
                    Confirmed · {fact.placeLabel}
                  </p>
                  {canDecide ? (
                    <button
                      type="button"
                      disabled={busyId === fact.id}
                      onClick={() => void decide(fact.id, "pending")}
                      className="text-[12px] font-medium text-carbon-blue/50 hover:text-carbon-blue disabled:opacity-50"
                    >
                      Return to inbox
                    </button>
                  ) : null}
                  {canDecide && fact.isCustom ? (
                    <button
                      type="button"
                      disabled={busyId === fact.id}
                      onClick={() => void removeCustomFact(fact.id)}
                      className="text-[12px] font-medium text-red-700/70 hover:text-red-700 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {dismissed.length > 0 ? (
        <details className="mt-5 border-t border-carbon-blue/8 pt-3">
          <summary className="cursor-pointer text-[12px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/55">
            Dismissed ({dismissed.length})
          </summary>
          <ul className="mt-2 space-y-3">
            {dismissed.map((fact) => (
              <li key={fact.id} id={`fact-${fact.id}`} className="border-t border-carbon-blue/8 pt-3">
                <FactBody fact={fact} impact={impactByFactId?.[fact.id]} />
                {canDecide ? (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === fact.id}
                      onClick={() => void decide(fact.id, "pending")}
                      className="rounded-md px-2.5 py-1 text-[12px] font-medium text-carbon-blue/65 hover:bg-carbon-blue/5 disabled:opacity-50"
                    >
                      Restore to inbox
                    </button>
                    {fact.isCustom ? (
                      <button
                        type="button"
                        disabled={busyId === fact.id}
                        onClick={() => void removeCustomFact(fact.id)}
                        className="rounded-md px-2.5 py-1 text-[12px] font-medium text-red-700/75 hover:bg-red-50 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function FactBody({
  fact,
  impact,
}: {
  fact: ResolvedMarketFact;
  impact?: MarketFactPortfolioImpact;
}) {
  const max = fact.budget?.reduce((peak, row) => Math.max(peak, row.millionDkk), 0) ?? 0;
  const staleReason = marketFactStaleReason(fact);
  const originLabel = fact.originKind ? ORIGIN_LABELS[fact.originKind] : null;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
          {fact.placeLabel}
          {fact.subjects.length > 0 ? ` · ${fact.subjects.slice(0, 2).join(" · ")}` : ""} ·{" "}
          {fact.asOf}
        </p>
        {originLabel ? (
          <span className="rounded bg-carbon-blue/8 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/70">
            {originLabel}
          </span>
        ) : null}
        {fact.windowLabel ? (
          <span className="rounded bg-upcycle-orange/10 px-2 py-0.5 text-[11px] font-semibold text-upcycle-orange">
            {fact.windowLabel}
          </span>
        ) : null}
        {staleReason ? (
          <span
            className="rounded bg-amber-500/12 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
            title={staleReason}
          >
            Needs refresh
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-[14px] font-semibold text-carbon-blue">{fact.title}</p>
      <p className="mt-1 text-[13px] leading-snug text-carbon-blue/80">{fact.statement}</p>
      <p className="mt-1 text-[13px] font-medium text-upcycle-orange">{fact.offerLine}</p>
      {fact.qualificationQuestion ? (
        <p className="mt-1.5 text-[12px] text-carbon-blue/75">
          <span className="font-semibold text-carbon-blue/60">Qualify: </span>
          {fact.qualificationQuestion}
        </p>
      ) : null}
      {impact && (impact.deals.length > 0 || impact.sellToCompanyCount > 0) ? (
        <div className="mt-2 rounded-md border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-2 text-[12px] text-carbon-blue/75">
          <span className="font-semibold text-carbon-blue">Portfolio impact: </span>
          {impact.deals.length > 0 ? (
            <>
              <span>
                {impact.deals.length} open deal{impact.deals.length === 1 ? "" : "s"} (
                {impact.deals.slice(0, 4).map((deal, index) => (
                  <span key={deal.id}>
                    {index > 0 ? ", " : null}
                    <Link
                      href={deal.href}
                      className="font-medium text-upcycle-orange hover:underline"
                    >
                      {deal.name}
                    </Link>
                  </span>
                ))}
                {impact.deals.length > 4 ? ` +${impact.deals.length - 4} more` : null})
              </span>
              {impact.sellToCompanyCount > 0 ? " · " : null}
            </>
          ) : null}
          {impact.sellToCompanyCount > 0 ? (
            <span>
              {impact.sellToCompanyCount} sell-to account
              {impact.sellToCompanyCount === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
      ) : null}
      <p className="mt-1.5 text-[12px] text-carbon-blue/65">
        Source:{" "}
        {fact.sourceUrl ? (
          <a
            href={fact.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-carbon-blue underline decoration-carbon-blue/30 hover:text-upcycle-orange"
          >
            {fact.source}
          </a>
        ) : (
          fact.source
        )}
      </p>
      {fact.budget && max > 0 ? (
        <div className="mt-3">
          <p className="text-[12px] text-carbon-blue/55">{fact.budgetNote}</p>
          <ul className="mt-2 space-y-1.5">
            {fact.budget.map((row) => (
              <li key={row.year} className="grid grid-cols-[3rem_1fr_4.5rem] items-center gap-2">
                <span className="text-[12px] text-carbon-blue/60">{row.year}</span>
                <span className="h-2 rounded-full bg-carbon-blue/8">
                  <span
                    className="block h-2 rounded-full bg-upcycle-orange"
                    style={{ width: `${Math.round((row.millionDkk / max) * 100)}%` }}
                  />
                </span>
                <span className="text-right text-[12px] text-carbon-blue/70">
                  {row.millionDkk} mDKK
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
