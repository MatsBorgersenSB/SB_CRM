/**
 * Firecrawl scrape wrapper for company website intelligence.
 * Scrapes only — callers persist discoveries as MarketFactRecord inbox rows
 * (never mutate Contact / Company / Opportunity directly).
 */

import "server-only";

import Firecrawl from "@mendable/firecrawl-js";

export type CompanyScrapeResult = {
  url: string;
  title: string | null;
  markdown: string;
  description: string | null;
  scrapeId: string | null;
};

export class FirecrawlConfigError extends Error {
  constructor(message = "FIRECRAWL_API_KEY is not configured") {
    super(message);
    this.name = "FirecrawlConfigError";
  }
}

export class FirecrawlScrapeError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "FirecrawlScrapeError";
    this.status = status;
  }
}

function getClient(): Firecrawl {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  if (!apiKey) throw new FirecrawlConfigError();
  return new Firecrawl({ apiKey });
}

function assertPublicHttpUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new FirecrawlScrapeError("Invalid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new FirecrawlScrapeError("URL must be http(s)");
  }
  const host = parsed.hostname.toLowerCase();
  // Defense in depth: do not send obviously local/private targets to Firecrawl.
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host) ||
    /^169\.254\.\d+\.\d+$/.test(host)
  ) {
    throw new FirecrawlScrapeError("URL host is not publicly scrapeable");
  }
  return parsed.toString();
}

/**
 * Scrape a company URL to markdown. Does not write to the database.
 */
export async function scrapeCompanyUrl(
  url: string,
): Promise<CompanyScrapeResult> {
  const target = assertPublicHttpUrl(url);
  const client = getClient();

  try {
    const doc = await client.scrape(target, { formats: ["markdown"] });
    const markdown =
      typeof doc.markdown === "string" ? doc.markdown.trim() : "";
    if (!markdown) {
      throw new FirecrawlScrapeError("Scrape returned empty markdown");
    }

    const meta = doc.metadata as
      | { title?: string; description?: string; scrapeId?: string }
      | undefined;

    return {
      url: target,
      title: typeof meta?.title === "string" ? meta.title.trim() || null : null,
      markdown,
      description:
        typeof meta?.description === "string"
          ? meta.description.trim() || null
          : null,
      scrapeId:
        typeof meta?.scrapeId === "string"
          ? meta.scrapeId
          : typeof doc.metadata?.scrapeId === "string"
            ? doc.metadata.scrapeId
            : null,
    };
  } catch (error) {
    if (
      error instanceof FirecrawlConfigError ||
      error instanceof FirecrawlScrapeError
    ) {
      throw error;
    }
    const message =
      error instanceof Error ? error.message : "Firecrawl scrape failed";
    throw new FirecrawlScrapeError(message);
  }
}
