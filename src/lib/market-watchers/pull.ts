import "server-only";

import { createMarketFactRecord } from "@/lib/market-facts-data";
import {
  AUTHORITATIVE_MARKET_SOURCES,
  type AuthoritativeMarketSource,
} from "@/lib/market-watchers/sources";
import { extractMarketWatchCandidate } from "@/lib/market-watchers/extract";
import { safeFetch } from "@/lib/security/safe-fetch";
import { isPublicHttpUrl } from "@/lib/security/safe-url";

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
  const result = await safeFetch(url, {
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: MAX_BYTES,
    overflow: "truncate",
    maxRedirects: 3,
    headers: {
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
      "User-Agent": "SmartCRM-MarketWatcher/1.0 (+https://standardbio.no)",
    },
  });
  if (!result.response.ok) {
    throw new Error(`HTTP ${result.response.status}`);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(result.body);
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
