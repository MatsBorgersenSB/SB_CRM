import { createHash } from "node:crypto";
import type { AuthoritativeMarketSource } from "@/lib/market-watchers/sources";
import type { CreateMarketFactInput } from "@/lib/market-facts-data";

export type ExtractedWatchCandidate =
  | {
      relevant: true;
      fingerprint: string;
      input: CreateMarketFactInput;
    }
  | {
      relevant: false;
      reason: string;
    };

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
}

function matchTag(html: string, regex: RegExp): string | null {
  const found = html.match(regex);
  if (!found || !found[1]) return null;
  const cleaned = decodeEntities(found[1].replace(/<[^>]+>/g, " "));
  return cleaned || null;
}

function extractIsoDate(html: string): string | null {
  const metaMatch = html.match(
    /<meta[^>]+(?:article:modified_time|article:published_time|dcterms\.modified|last-modified|date)[^>]+content=["'](\d{4}-\d{2}-\d{2})/i,
  );
  if (metaMatch?.[1]) return metaMatch[1];

  const timeMatch = html.match(/<time[^>]+datetime=["'](\d{4}-\d{2}-\d{2})/i);
  if (timeMatch?.[1]) return timeMatch[1];

  return null;
}

function extractRelevantExcerpt(text: string, keywords: string[]): string | null {
  const lower = text.toLowerCase();
  for (const kw of keywords) {
    const idx = lower.indexOf(kw.toLowerCase());
    if (idx === -1) continue;
    const start = Math.max(0, idx - 120);
    const end = Math.min(text.length, idx + 360);
    let slice = text.slice(start, end).trim();
    if (start > 0) slice = `…${slice.replace(/^\S+\s+/, "")}`;
    if (end < text.length) slice = `${slice.replace(/\s+\S+$/, "")}…`;
    return slice;
  }
  return null;
}

/**
 * Pure, deterministic extractor for authoritative policy/funding pages.
 * Reality First: never invents claims; requires a direct keyword match and quotes
 * the page's own metadata/excerpt verbatim for human confirmation.
 */
export function extractMarketWatchCandidate(
  source: AuthoritativeMarketSource,
  html: string,
  fetchedAt: Date = new Date(),
): ExtractedWatchCandidate {
  const title =
    matchTag(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ??
    matchTag(html, /<title[^>]*>([\s\S]*?)<\/title>/i) ??
    source.name;

  const metaDescription =
    matchTag(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ??
    matchTag(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);

  const plainText = stripHtml(html);
  const combined = `${title} ${metaDescription ?? ""} ${plainText}`;
  const lowerCombined = combined.toLowerCase();

  const matchedKeywords = source.requiredKeywords.filter((kw) =>
    lowerCombined.includes(kw.toLowerCase()),
  );
  if (matchedKeywords.length === 0) {
    return {
      relevant: false,
      reason: `No relevant keywords (${source.requiredKeywords.join(", ")}) found on page.`,
    };
  }

  const excerpt = extractRelevantExcerpt(plainText, matchedKeywords);
  const statement = [metaDescription, excerpt]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(" — ")
    .slice(0, 900);

  if (statement.length < 30) {
    return {
      relevant: false,
      reason: "Extracted text too short to form a verifiable market statement.",
    };
  }

  const asOf = extractIsoDate(html) ?? fetchedAt.toISOString().slice(0, 10);
  const fingerprint = createHash("sha256")
    .update(`${source.id}|${title}|${statement.slice(0, 400)}`)
    .digest("hex")
    .slice(0, 16);

  return {
    relevant: true,
    fingerprint,
    input: {
      title: `${source.name}: ${title}`.slice(0, 170),
      placeId: source.placeId,
      subjects: [...new Set([...source.subjects, ...matchedKeywords.slice(0, 3)])],
      dealTerms: source.dealTerms,
      statement,
      offerLine: source.defaultOfferLine,
      qualificationQuestion: source.defaultQualificationQuestion,
      offerImplication: source.offerImplication,
      asOf,
      source: source.name,
      sourceUrl: source.url,
      originKind: "watcher",
      originRefId: `watcher:${source.id}:${fingerprint}`,
      createdBy: "market-watcher",
    },
  };
}
