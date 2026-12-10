import { NextResponse } from "next/server";
import { canUploadSmartDocs } from "@/lib/permissions";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { isPublicHttpUrl } from "@/lib/source-findings";
import {
  isMarketPlaceId,
  type MarketFactOfferImplication,
  type MarketFactOriginKind,
  type MarketPlaceId,
} from "@/lib/market-facts";
import { createMarketFactRecord } from "@/lib/market-facts-data";

const VALID_ORIGINS = new Set<MarketFactOriginKind>([
  "manual",
  "finding",
  "research_report",
  "watcher",
  "discovery",
]);

const VALID_OFFERS = new Set<MarketFactOfferImplication>([
  "paid_feasibility",
  "engineering",
  "machinery",
  "watch",
]);

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/[,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * POST /api/market-facts/inbox
 * Adds a sourced Market Fact into the human-confirmation inbox (never auto-confirmed).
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
  const role = actor.role;
  if (!canUploadSmartDocs(role) && role !== "admin") {
    return NextResponse.json(
      { error: "You cannot add market facts with this role" },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const statement = typeof body.statement === "string" ? body.statement.trim() : "";
  const offerLine = typeof body.offerLine === "string" ? body.offerLine.trim() : "";
  const source = typeof body.source === "string" ? body.source.trim() : "";
  const placeRaw = typeof body.placeId === "string" ? body.placeId.trim().toLowerCase() : "europe";
  const placeId: MarketPlaceId = isMarketPlaceId(placeRaw) ? placeRaw : "europe";

  if (!title || !statement || !offerLine || !source) {
    return NextResponse.json(
      {
        error:
          "Reality First: title, statement, commercial implication (offerLine), and source are all required.",
      },
      { status: 400 },
    );
  }

  const sourceUrlRaw = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
  if (sourceUrlRaw && !isPublicHttpUrl(sourceUrlRaw)) {
    return NextResponse.json(
      { error: "sourceUrl must be a public http(s) URL" },
      { status: 400 },
    );
  }

  const originRaw = typeof body.originKind === "string" ? body.originKind.trim() : "manual";
  const originKind: MarketFactOriginKind = VALID_ORIGINS.has(originRaw as MarketFactOriginKind)
    ? (originRaw as MarketFactOriginKind)
    : "manual";

  const offerRaw =
    typeof body.offerImplication === "string" ? body.offerImplication.trim() : "";
  const offerImplication: MarketFactOfferImplication | null = VALID_OFFERS.has(
    offerRaw as MarketFactOfferImplication,
  )
    ? (offerRaw as MarketFactOfferImplication)
    : null;

  const createdBy = actor.email || actor.name || role;

  try {
    const result = await createMarketFactRecord({
      title,
      placeId,
      subjects: parseStringArray(body.subjects),
      dealTerms: parseStringArray(body.dealTerms),
      statement,
      offerLine,
      qualificationQuestion:
        typeof body.qualificationQuestion === "string" ? body.qualificationQuestion : null,
      offerImplication,
      deadlineDate: typeof body.deadlineDate === "string" ? body.deadlineDate : null,
      windowLabel: typeof body.windowLabel === "string" ? body.windowLabel : null,
      asOf: typeof body.asOf === "string" ? body.asOf : null,
      source,
      sourceUrl: sourceUrlRaw || null,
      originKind,
      originRefId: typeof body.originRefId === "string" ? body.originRefId : null,
      createdBy,
    });

    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 });
  } catch (error) {
    console.warn(
      "[market-facts/inbox] create failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Could not save market fact to inbox" },
      { status: 500 },
    );
  }
}
