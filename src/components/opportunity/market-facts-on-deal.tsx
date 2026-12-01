"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { marketFactsForDeal, type ResolvedMarketFact } from "@/lib/market-facts";

export function MarketFactsOnDeal({
  country,
  feedstock,
  industry,
}: {
  country?: string | null;
  feedstock?: string | null;
  industry?: string | null;
}) {
  const [facts, setFacts] = useState<ResolvedMarketFact[] | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/market-facts")
      .then(async (response) => {
        if (!response.ok) return;
        const payload = (await response.json().catch(() => null)) as {
          facts?: ResolvedMarketFact[];
        } | null;
        if (!cancelled) setFacts(payload?.facts ?? []);
      })
      .catch(() => {
        if (!cancelled) setFacts([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!facts) return null;
  const rows = marketFactsForDeal(facts, { country, feedstock, industry });
  const place = country?.trim() || "this country";

  const copyQuestion = async (fact: ResolvedMarketFact) => {
    const text = fact.qualificationQuestion
      ? `${fact.qualificationQuestion}\n\nContext (${fact.title}): ${fact.offerLine}\nSource: ${fact.source}`
      : `${fact.title}: ${fact.offerLine}\nSource: ${fact.source}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(fact.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === fact.id ? null : prev)), 2000);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <section className="rounded-lg border border-carbon-blue/10 bg-white px-4 py-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-carbon-blue/65">
            From the market
          </p>
          <h2 className="mt-1 text-[16px] font-semibold text-carbon-blue">
            Confirmed facts for {place}
          </h2>
        </div>
        <Link
          href="/growth/market-intelligence"
          className="text-[12px] font-semibold text-upcycle-orange hover:underline"
        >
          Manage facts
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-[13px] leading-relaxed text-carbon-blue/60">
          No confirmed market fact covers {place}
          {feedstock?.trim() ? ` and ${feedstock.trim()}` : ""}.{" "}
          <Link href="/growth/market-intelligence" className="font-semibold text-upcycle-orange hover:underline">
            Open Market Intelligence
          </Link>{" "}
          to confirm the inbox.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rows.map((fact) => (
            <li key={fact.id} className="border-t border-carbon-blue/8 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                  {fact.placeLabel}
                </p>
                {fact.windowLabel ? (
                  <span className="rounded bg-upcycle-orange/10 px-1.5 py-0.5 text-[11px] font-semibold text-upcycle-orange">
                    {fact.windowLabel}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[13px] font-semibold text-carbon-blue">
                <Link
                  href={`/growth/market-intelligence#fact-${encodeURIComponent(fact.id)}`}
                  className="hover:text-upcycle-orange hover:underline"
                >
                  {fact.title}
                </Link>
              </p>
              <p className="mt-1 text-[13px] leading-snug text-carbon-blue/75">{fact.offerLine}</p>
              {fact.qualificationQuestion ? (
                <p className="mt-1.5 text-[12px] leading-snug text-carbon-blue/70">
                  <span className="font-semibold text-carbon-blue/60">Ask customer: </span>
                  {fact.qualificationQuestion}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-carbon-blue/55">Source: {fact.source}</p>
                <button
                  type="button"
                  onClick={() => void copyQuestion(fact)}
                  className="rounded border border-carbon-blue/15 px-2 py-0.5 text-[11px] font-semibold text-carbon-blue/70 hover:border-upcycle-orange hover:text-upcycle-orange"
                >
                  {copiedId === fact.id ? "Copied" : "Copy question"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
