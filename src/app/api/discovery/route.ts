import { NextResponse } from "next/server";

import { persistScrapedCompanyAsMarketFact } from "@/lib/discovery/firecrawl-market-fact";
import {
  FirecrawlConfigError,
  FirecrawlScrapeError,
  scrapeCompanyUrl,
} from "@/lib/integrations/firecrawl";
import { isMarketPlaceId, type MarketPlaceId } from "@/lib/market-facts";
import { canUploadSmartDocs } from "@/lib/permissions";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * POST /api/discovery
 * Scrape a company URL via Firecrawl and land intelligence in MarketFactRecord
 * inbox (decision null). Never mutates Contact / Company / Opportunity.
 */
export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  // Same write gate as POST /api/market-facts/inbox.
  if (!canUploadSmartDocs(actor.role) && actor.role !== "admin") {
    return NextResponse.json(
      { error: "You cannot add market facts with this role" },
      { status: 403 },
    );
  }

  let body: { url?: string; placeId?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const url = body.url?.trim();
  if (!url) {
    return NextResponse.json({ error: "Website URL is required" }, { status: 400 });
  }

  const placeRaw = body.placeId?.trim().toLowerCase() ?? "europe";
  const placeId: MarketPlaceId = isMarketPlaceId(placeRaw) ? placeRaw : "europe";

  try {
    const scrape = await scrapeCompanyUrl(url);
    const createdBy = actor.email || actor.name || actor.role;
    const result = await persistScrapedCompanyAsMarketFact({
      scrape,
      placeId,
      createdBy,
    });

    return NextResponse.json(
      {
        scrape: {
          url: scrape.url,
          title: scrape.title,
          description: scrape.description,
          markdownChars: scrape.markdown.length,
        },
        marketFact: {
          createdId: result.createdId,
          deduplicated: result.deduplicated,
          originKind: "discovery",
          decision: null,
        },
        // Same shape as /api/market-facts/inbox (resolved catalog + customs).
        facts: result.facts,
      },
      { status: result.deduplicated ? 200 : 201 },
    );
  } catch (error) {
    if (error instanceof FirecrawlConfigError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (error instanceof FirecrawlScrapeError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.warn(
      "[discovery] scrape failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Discovery scrape failed" },
      { status: 500 },
    );
  }
}
