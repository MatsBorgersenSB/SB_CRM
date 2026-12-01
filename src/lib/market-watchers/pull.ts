import "server-only";

import { isPublicHttpUrl } from "@/lib/source-findings";
import { createMarketFactRecord } from "@/lib/market-facts-data";
import {
  AUTHORITATIVE_MARKET_SOURCES,
  type AuthoritativeMarketSource,
} from "@/lib/market-watchers/sources";
import { extractMarketWatchCandidate } from "@/lib/market-watchers/extract";

const FETCH_TIMEOUT_MS = 8000;
const MAX_BYTES = 750_000;

export type MarketWatchSourceOutcome = {
  sourceId: string;
  sourceName: string;
  status: "created" | "unchanged" | "irrelevant" | "error";
  factId?: string;
  detail?: string;
};

export type MarketWatchSummary = {
  checked: number;
  created: number;
  unchanged: number;
  irrelevant: number;
  errors: number;
  outcomes: MarketWatchSourceOutcome[];
};

async function fetchLimitedHtml(url: string): Promise<string> {
  if (!isPublicHttpUrl(url)) {
    throw new Error("Blocked non-public source URL");
  }
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
      "User-Agent": "SmartCRM-MarketWatcher/1.0 (+https://standardbio.no)",
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const reader = response.body?.getReader();
  if (!reader) return (await response.text()).slice(0, MAX_BYTES);

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const remaining = MAX_BYTES - total;
    chunks.push(value.byteLength > remaining ? value.slice(0, remaining) : value);
    total += value.byteLength;
  }
  void reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString("utf-8");
}

export async function pullSingleAuthoritativeMarketSource(
  source: AuthoritativeMarketSource,
): Promise<MarketWatchSourceOutcome> {
  try {
    const html = await fetchLimitedHtml(source.url);
    const candidate = extractMarketWatchCandidate(source, html, new Date());
    if (!candidate.relevant) {
      return {
        sourceId: source.id,
        sourceName: source.name,
        status: "irrelevant",
        detail: candidate.reason,
      };
    }

    const saved = await createMarketFactRecord(candidate.input);
    if (saved.deduplicated) {
      return {
        sourceId: source.id,
        sourceName: source.name,
        status: "unchanged",
        factId: saved.createdId,
      };
    }
    return {
      sourceId: source.id,
      sourceName: source.name,
      status: "created",
      factId: saved.createdId,
    };
  } catch (error) {
    return {
      sourceId: source.id,
      sourceName: source.name,
      status: "error",
      detail: error instanceof Error ? error.message : "Fetch failed",
    };
  }
}

export async function pullAuthoritativeMarketUpdates(
  sources: AuthoritativeMarketSource[] = AUTHORITATIVE_MARKET_SOURCES,
): Promise<MarketWatchSummary> {
  const outcomes: MarketWatchSourceOutcome[] = [];
  let created = 0;
  let unchanged = 0;
  let irrelevant = 0;
  let errors = 0;

  for (const source of sources) {
    const outcome = await pullSingleAuthoritativeMarketSource(source);
    outcomes.push(outcome);
    if (outcome.status === "created") created += 1;
    else if (outcome.status === "unchanged") unchanged += 1;
    else if (outcome.status === "irrelevant") irrelevant += 1;
    else errors += 1;
  }

  return {
    checked: sources.length,
    created,
    unchanged,
    irrelevant,
    errors,
    outcomes,
  };
}
