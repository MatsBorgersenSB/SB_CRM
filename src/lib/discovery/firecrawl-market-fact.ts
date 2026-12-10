/**
 * Turn a Firecrawl company scrape into a MarketFactRecord inbox candidate.
 * Never confirms the fact; never mutates Contact/Company/Opportunity.
 */

import "server-only";

import { createHash } from "node:crypto";

import { runStructuredTask } from "@/lib/ai/llm-client";
import { MarketFactSchema } from "@/lib/ai/schemas";
import type { CompanyScrapeResult } from "@/lib/integrations/firecrawl";
import {
  createMarketFactRecord,
  type CreateMarketFactInput,
} from "@/lib/market-facts-data";
import type { MarketPlaceId } from "@/lib/market-facts";

const MAX_MARKDOWN_FOR_LLM = 12_000;

function originRefForUrl(url: string): string {
  return createHash("sha256").update(url.trim().toLowerCase()).digest("hex").slice(0, 24);
}

function heuristicMarketFact(
  scrape: CompanyScrapeResult,
  placeId: MarketPlaceId,
): CreateMarketFactInput {
  const host = (() => {
    try {
      return new URL(scrape.url).hostname.replace(/^www\./, "");
    } catch {
      return scrape.url;
    }
  })();

  const title =
    scrape.title?.slice(0, 180) ||
    `Company website intelligence — ${host}`;

  const excerpt = scrape.markdown
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 900);

  const statement =
    scrape.description?.trim().slice(0, 1400) ||
    excerpt ||
    `Scraped public website content from ${scrape.url}. Review before acting.`;

  return {
    title,
    placeId,
    subjects: ["company", "website", host.split(".")[0] ?? "company"].filter(Boolean),
    dealTerms: [],
    statement,
    offerLine:
      "Website intelligence only — classify relationship posture before inventing an opportunity.",
    qualificationQuestion:
      "What on this site is verified commercial intent versus marketing language?",
    offerImplication: "watch",
    asOf: new Date().toISOString().slice(0, 10),
    source: `Firecrawl scrape · ${host}`,
    sourceUrl: scrape.url,
    originKind: "discovery",
    originRefId: originRefForUrl(scrape.url),
  };
}

async function extractMarketFactFromScrape(
  scrape: CompanyScrapeResult,
  placeId: MarketPlaceId,
): Promise<CreateMarketFactInput> {
  const fallback = heuristicMarketFact(scrape, placeId);
  const markdown = scrape.markdown.slice(0, MAX_MARKDOWN_FOR_LLM);

  const extracted = await runStructuredTask({
    task: "discovery-market-fact",
    system: `You extract ONE sourced market/company intelligence card from a scraped company website.
Rules (strict):
- Use ONLY what the page states. Never invent customers, deals, people, budgets, or deadlines.
- statement: what the company/page actually says that a BD rep should know.
- offerLine: commercial implication for Standard Bio (or "watch" posture if unclear).
- impact belongs inside offerLine / qualificationQuestion — keep Reality First.
- placeId must be europe|nordics|denmark|sweden|norway; prefer europe when unclear.
- source must cite the website hostname.
- If the page is thin, still return a conservative watch card — never fabricate richness.`,
    user: `URL: ${scrape.url}\nTitle: ${scrape.title ?? "(none)"}\nDescription: ${scrape.description ?? "(none)"}\n\nMarkdown:\n${markdown}`,
    toolName: "record_market_fact",
    toolDescription: "Record one market/company intelligence fact from the scrape.",
    schema: MarketFactSchema,
    maxTokens: 1200,
  });

  if (!extracted) return fallback;

  // Prefer validated http(s) from Zod; otherwise the scrape URL (already asserted).
  const sourceUrl = extracted.sourceUrl || scrape.url;

  return {
    title: extracted.title,
    placeId: extracted.placeId ?? placeId,
    subjects: extracted.subjects ?? [],
    dealTerms: extracted.dealTerms ?? [],
    statement: extracted.statement,
    offerLine: extracted.offerLine,
    qualificationQuestion: extracted.qualificationQuestion,
    offerImplication: extracted.offerImplication,
    deadlineDate: extracted.deadlineDate,
    windowLabel: extracted.windowLabel,
    asOf: extracted.asOf,
    source: extracted.source || fallback.source,
    sourceUrl,
    originKind: "discovery",
    originRefId: originRefForUrl(scrape.url),
  };
}

export async function persistScrapedCompanyAsMarketFact(input: {
  scrape: CompanyScrapeResult;
  placeId?: MarketPlaceId;
  createdBy?: string | null;
}) {
  const placeId = input.placeId ?? "europe";
  const factInput = await extractMarketFactFromScrape(input.scrape, placeId);
  return createMarketFactRecord({
    ...factInput,
    createdBy: input.createdBy ?? null,
  });
}
