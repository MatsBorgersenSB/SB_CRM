import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma";
import { getPrisma } from "@/lib/prisma";
import {
  isMarketPlaceId,
  MARKET_FACTS,
  placeLabelForId,
  resolveMarketFacts,
  type MarketFactDecision,
  type MarketFactOfferImplication,
  type MarketFactOriginKind,
  type MarketPlaceId,
  type ResolvedMarketFact,
} from "@/lib/market-facts";

function isDecision(value: string | null | undefined): value is MarketFactDecision {
  return value === "confirmed" || value === "dismissed";
}

function isOfferImplication(
  value: string | null | undefined,
): value is MarketFactOfferImplication {
  return (
    value === "paid_feasibility" ||
    value === "engineering" ||
    value === "machinery" ||
    value === "watch"
  );
}

function isOriginKind(value: string | null | undefined): value is MarketFactOriginKind {
  return (
    value === "catalog" ||
    value === "manual" ||
    value === "finding" ||
    value === "research_report" ||
    value === "watcher" ||
    value === "discovery"
  );
}

export function isCatalogMarketFactId(factId: string): boolean {
  return MARKET_FACTS.some((fact) => fact.id === factId);
}

export async function readMarketFacts(): Promise<ResolvedMarketFact[]> {
  const decisions: Record<string, MarketFactDecision | undefined> = {};
  const customFacts: ResolvedMarketFact[] = [];

  try {
    const prisma = getPrisma();
    const [decisionRows, customRows] = await Promise.all([
      prisma.marketFactDecision.findMany().catch(() => []),
      prisma.marketFactRecord
        .findMany({ orderBy: { createdAt: "desc" } })
        .catch(() => []),
    ]);

    for (const row of decisionRows) {
      if (isDecision(row.decision)) decisions[row.factId] = row.decision;
    }

    for (const row of customRows) {
      const placeId: MarketPlaceId = isMarketPlaceId(row.placeId)
        ? row.placeId
        : "europe";
      customFacts.push({
        id: row.id,
        title: row.title,
        placeId,
        placeLabel: row.placeLabel || placeLabelForId(placeId),
        subjects: row.subjects ?? [],
        dealTerms: row.dealTerms?.length ? row.dealTerms : undefined,
        statement: row.statement,
        offerLine: row.offerLine,
        qualificationQuestion: row.qualificationQuestion ?? undefined,
        offerImplication: isOfferImplication(row.offerImplication)
          ? row.offerImplication
          : undefined,
        deadlineDate: row.deadlineDate ?? undefined,
        windowLabel: row.windowLabel ?? undefined,
        asOf: row.asOf,
        source: row.source,
        sourceUrl: row.sourceUrl ?? undefined,
        originKind: isOriginKind(row.originKind) ? row.originKind : "manual",
        originRefId: row.originRefId ?? undefined,
        isCustom: true,
        decision: isDecision(row.decision) ? row.decision : undefined,
      });
    }
  } catch (error) {
    console.warn(
      "[market-facts] database read unavailable:",
      error instanceof Error ? error.message : error,
    );
  }

  return [...customFacts, ...resolveMarketFacts(decisions)];
}

export async function saveMarketFactDecision(
  factId: string,
  decision: MarketFactDecision | "pending",
  decidedBy?: string | null,
): Promise<ResolvedMarketFact[]> {
  const prisma = getPrisma();
  if (isCatalogMarketFactId(factId)) {
    if (decision === "pending") {
      await prisma.marketFactDecision.deleteMany({
        where: { factId },
      });
    } else {
      await prisma.marketFactDecision.upsert({
        where: { factId },
        create: { factId, decision },
        update: { decision },
      });
    }
  } else {
    const existing = await prisma.marketFactRecord.findUnique({
      where: { id: factId },
      select: { id: true },
    });
    if (!existing) {
      throw new Error(`Unknown market fact id: ${factId}`);
    }
    await prisma.marketFactRecord.update({
      where: { id: factId },
      data: {
        decision: decision === "pending" ? null : decision,
        decidedBy: decision === "pending" ? null : (decidedBy ?? null),
        decidedAt: decision === "pending" ? null : new Date(),
      },
    });
  }
  return readMarketFacts();
}

export type CreateMarketFactInput = {
  title: string;
  placeId: MarketPlaceId;
  subjects?: string[];
  dealTerms?: string[];
  statement: string;
  offerLine: string;
  qualificationQuestion?: string | null;
  offerImplication?: MarketFactOfferImplication | null;
  deadlineDate?: string | null;
  windowLabel?: string | null;
  asOf?: string | null;
  source: string;
  sourceUrl?: string | null;
  originKind?: MarketFactOriginKind;
  originRefId?: string | null;
  createdBy?: string | null;
};

export async function createMarketFactRecord(
  input: CreateMarketFactInput,
): Promise<{ facts: ResolvedMarketFact[]; createdId: string; deduplicated: boolean }> {
  const prisma = getPrisma();
  const originKind = input.originKind ?? "manual";
  const originRefId = input.originRefId?.trim() || null;

  if (originRefId) {
    const existing = await prisma.marketFactRecord.findUnique({
      where: {
        originKind_originRefId: { originKind, originRefId },
      },
      select: { id: true },
    });
    if (existing) {
      return {
        facts: await readMarketFacts(),
        createdId: existing.id,
        deduplicated: true,
      };
    }
  }

  const id = `mf-${randomUUID().slice(0, 12)}`;
  const asOf =
    input.asOf && /^\d{4}-\d{2}-\d{2}$/.test(input.asOf.trim())
      ? input.asOf.trim()
      : new Date().toISOString().slice(0, 10);

  const data = {
    id,
    title: input.title.trim().slice(0, 180),
    placeId: input.placeId,
    placeLabel: placeLabelForId(input.placeId),
    subjects: (input.subjects ?? [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 8),
    dealTerms: (input.dealTerms ?? [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 12),
    statement: input.statement.trim().slice(0, 1400),
    offerLine: input.offerLine.trim().slice(0, 500),
    qualificationQuestion: input.qualificationQuestion?.trim().slice(0, 400) || null,
    offerImplication: input.offerImplication ?? null,
    deadlineDate:
      input.deadlineDate && /^\d{4}-\d{2}-\d{2}$/.test(input.deadlineDate.trim())
        ? input.deadlineDate.trim()
        : null,
    windowLabel: input.windowLabel?.trim().slice(0, 120) || null,
    asOf,
    source: input.source.trim().slice(0, 300),
    sourceUrl: input.sourceUrl?.trim().slice(0, 600) || null,
    originKind,
    originRefId,
    decision: null,
    createdBy: input.createdBy?.trim() || null,
  };

  try {
    await prisma.marketFactRecord.create({ data });
  } catch (error) {
    if (
      originRefId &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const raced = await prisma.marketFactRecord.findUnique({
        where: {
          originKind_originRefId: { originKind, originRefId },
        },
        select: { id: true },
      });
      if (raced) {
        return {
          facts: await readMarketFacts(),
          createdId: raced.id,
          deduplicated: true,
        };
      }
    }
    throw error;
  }

  const { scheduleKnowledgeEmbeddingUpsert } = await import("@/lib/ai/embeddings");
  scheduleKnowledgeEmbeddingUpsert({
    kind: "market_fact",
    sourceId: id,
    content: [data.title, data.statement, data.offerLine].filter(Boolean).join("\n"),
  });

  return {
    facts: await readMarketFacts(),
    createdId: id,
    deduplicated: false,
  };
}

export async function deleteMarketFactRecord(
  factId: string,
): Promise<ResolvedMarketFact[]> {
  if (isCatalogMarketFactId(factId)) {
    throw new Error("Built-in catalog market facts cannot be deleted; dismiss them instead.");
  }
  await getPrisma().marketFactRecord.deleteMany({
    where: { id: factId },
  });
  return readMarketFacts();
}
