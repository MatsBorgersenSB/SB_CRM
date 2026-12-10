import { NextResponse } from "next/server";
import {
  searchEuropeanRegisters,
  type UnifiedEuropeanCompany,
} from "@/lib/integrations/company-registers";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

const TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 100;
const cache = new Map<string, { expiresAt: number; value: UnifiedEuropeanCompany[] }>();

function pruneCache(now = Date.now()) {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function setCache(key: string, value: UnifiedEuropeanCompany[]) {
  pruneCache();
  cache.set(key, { expiresAt: Date.now() + TTL_MS, value });
}

/**
 * GET /api/discovery/registry?q=...&country=NO&domain=example.no
 * Pan-European business registry lookup (Nordic, DE, AT, CH, Benelux, UK, ES, PT, IT, FR, EE, VIES).
 */
export async function GET(request: Request) {
  try {
    await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim();
  const country = url.searchParams.get("country")?.trim() || undefined;
  const domain = url.searchParams.get("domain")?.trim() || undefined;

  if (!q || q.length < 2) {
    return NextResponse.json(
      { error: "Missing or too-short query parameter: q (min 2 chars)" },
      { status: 400 },
    );
  }

  const cacheKey = `${q.toLowerCase()}|${(country ?? "").toUpperCase()}|${(domain ?? "").toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return NextResponse.json(
      { results: cached.value },
      { headers: { "Cache-Control": "private, max-age=60" } },
    );
  }

  try {
    const results = await searchEuropeanRegisters(q, {
      countryCodeHint: country,
      domainHint: domain,
      limit: 12,
      concurrency: 4,
      adapterTimeoutMs: 8_000,
    });
    setCache(cacheKey, results);
    return NextResponse.json(
      { results },
      { headers: { "Cache-Control": "private, max-age=60" } },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Registry search failed";
    return NextResponse.json({ error: message, results: [] }, { status: 502 });
  }
}
