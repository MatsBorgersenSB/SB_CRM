/**
 * pgvector semantic memory for KnowledgeProposal / MarketFact content.
 * Never writes Contact / Company / Opportunity registries.
 */

import "server-only";

import { randomUUID } from "crypto";

import { embed } from "ai";
import { openai } from "@ai-sdk/openai";

import { getPrisma } from "@/lib/prisma";

export type KnowledgeEmbeddingKind =
  | "knowledge_proposal"
  | "market_fact"
  | "opportunity_insight"
  | "document_chunk"
  | (string & {});

export type UpsertKnowledgeEmbeddingInput = {
  kind: KnowledgeEmbeddingKind;
  sourceId: string;
  content: string;
  opportunityId?: string | null;
  companyId?: string | null;
};

export type KnowledgeEmbeddingHit = {
  id: string;
  kind: string;
  sourceId: string;
  opportunityId: string | null;
  companyId: string | null;
  content: string;
  createdAt: Date;
  similarity: number;
};

export type SearchKnowledgeEmbeddingsInput = {
  query: string;
  limit?: number;
  opportunityId?: string | null;
  companyId?: string | null;
  kind?: KnowledgeEmbeddingKind | null;
};

function hasOpenAiKey(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function toVectorLiteral(values: readonly number[]): string {
  return `[${values.join(",")}]`;
}

async function embedText(value: string): Promise<number[] | null> {
  if (!hasOpenAiKey()) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  try {
    const { embedding } = await embed({
      model: openai.embeddingModel("text-embedding-3-small"),
      value: trimmed,
    });
    if (!Array.isArray(embedding) || embedding.length === 0) return null;
    return embedding;
  } catch (error) {
    console.warn(
      "[embeddings] embed failed:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/**
 * Upsert a knowledge embedding by (kind, sourceId).
 * No-ops when OPENAI_API_KEY is missing or content is empty.
 */
export async function upsertKnowledgeEmbedding(
  input: UpsertKnowledgeEmbeddingInput,
): Promise<{ id: string } | null> {
  const kind = input.kind.trim();
  const sourceId = input.sourceId.trim();
  const content = input.content.trim();
  if (!kind || !sourceId || !content) return null;

  const embedding = await embedText(content);
  if (!embedding) return null;

  const prisma = getPrisma();
  const id = randomUUID();
  const vectorStr = toVectorLiteral(embedding);
  const opportunityId = input.opportunityId?.trim() || null;
  const companyId = input.companyId?.trim() || null;

  await prisma.$executeRaw`
    DELETE FROM "knowledge_embeddings"
    WHERE "kind" = ${kind} AND "sourceId" = ${sourceId}
  `;

  await prisma.$executeRaw`
    INSERT INTO "knowledge_embeddings" (
      "id",
      "kind",
      "sourceId",
      "opportunityId",
      "companyId",
      "content",
      "embedding",
      "createdAt"
    )
    VALUES (
      ${id},
      ${kind},
      ${sourceId},
      ${opportunityId},
      ${companyId},
      ${content},
      ${vectorStr}::vector,
      CURRENT_TIMESTAMP
    )
  `;

  return { id };
}

/**
 * Cosine similarity search over knowledge_embeddings.
 * Returns [] when OPENAI_API_KEY is missing or embedding fails.
 * Does not select the Unsupported vector column.
 */
export async function searchKnowledgeEmbeddings(
  input: SearchKnowledgeEmbeddingsInput,
): Promise<KnowledgeEmbeddingHit[]> {
  const query = input.query.trim();
  if (!query) return [];

  const embedding = await embedText(query);
  if (!embedding) return [];

  const limit = Math.min(Math.max(input.limit ?? 8, 1), 50);
  const vectorStr = toVectorLiteral(embedding);
  const opportunityId = input.opportunityId?.trim() || null;
  const companyId = input.companyId?.trim() || null;
  const kind = input.kind?.trim() || null;

  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<KnowledgeEmbeddingHit[]>`
    SELECT
      "id",
      "kind",
      "sourceId",
      "opportunityId",
      "companyId",
      "content",
      "createdAt",
      (1 - ("embedding" <=> ${vectorStr}::vector))::float8 AS "similarity"
    FROM "knowledge_embeddings"
    WHERE
      (${opportunityId}::text IS NULL OR "opportunityId" = ${opportunityId})
      AND (${companyId}::text IS NULL OR "companyId" = ${companyId})
      AND (${kind}::text IS NULL OR "kind" = ${kind})
    ORDER BY "embedding" <=> ${vectorStr}::vector
    LIMIT ${limit}
  `;

  return rows.map((row) => ({
    ...row,
    similarity: Number(row.similarity),
  }));
}

/** Fire-and-forget upsert — never blocks the create path. */
export function scheduleKnowledgeEmbeddingUpsert(
  input: UpsertKnowledgeEmbeddingInput,
): void {
  void upsertKnowledgeEmbedding(input).catch((error) => {
    console.warn(
      "[embeddings] async upsert failed:",
      error instanceof Error ? error.message : error,
    );
  });
}

/** Keyword fallback when embeddings are unavailable. */
export async function searchKnowledgeKeyword(input: {
  query: string;
  limit?: number;
  opportunityId?: string | null;
  companyId?: string | null;
  kind?: KnowledgeEmbeddingKind | null;
}): Promise<KnowledgeEmbeddingHit[]> {
  const query = input.query.trim();
  if (!query) return [];

  const limit = Math.min(Math.max(input.limit ?? 8, 1), 50);
  const opportunityId = input.opportunityId?.trim() || null;
  const companyId = input.companyId?.trim() || null;
  const kind = input.kind?.trim() || null;
  const prisma = getPrisma();
  const hits: KnowledgeEmbeddingHit[] = [];

  const wantProposals = !kind || kind === "knowledge_proposal";
  const wantFacts = !kind || kind === "market_fact";

  if (wantProposals) {
    const proposals = await prisma.knowledgeProposalRecord.findMany({
      where: {
        AND: [
          {
            OR: [
              { statement: { contains: query, mode: "insensitive" } },
              { impact: { contains: query, mode: "insensitive" } },
              { evidence: { contains: query, mode: "insensitive" } },
            ],
          },
          ...(opportunityId ? [{ opportunityId }] : []),
          ...(companyId ? [{ companyId }] : []),
        ],
      },
      select: {
        id: true,
        statement: true,
        impact: true,
        opportunityId: true,
        companyId: true,
        createdAt: true,
        editedStatement: true,
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    for (const row of proposals) {
      hits.push({
        id: `kw-proposal-${row.id}`,
        kind: "knowledge_proposal",
        sourceId: row.id,
        opportunityId: row.opportunityId,
        companyId: row.companyId,
        content: `${row.editedStatement ?? row.statement}\n${row.impact}`.trim(),
        createdAt: row.createdAt,
        similarity: 0,
      });
    }
  }

  if (wantFacts && hits.length < limit) {
    const facts = await prisma.marketFactRecord.findMany({
      where: {
        OR: [
          { title: { contains: query, mode: "insensitive" } },
          { statement: { contains: query, mode: "insensitive" } },
          { offerLine: { contains: query, mode: "insensitive" } },
          { source: { contains: query, mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        title: true,
        statement: true,
        offerLine: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: limit - hits.length,
    });

    for (const row of facts) {
      hits.push({
        id: `kw-fact-${row.id}`,
        kind: "market_fact",
        sourceId: row.id,
        opportunityId: null,
        companyId: null,
        content: `${row.title}\n${row.statement}\n${row.offerLine}`.trim(),
        createdAt: row.createdAt,
        similarity: 0,
      });
    }
  }

  return hits.slice(0, limit);
}

/** Prefer semantic search; fall back to keyword when OPENAI_API_KEY is missing. */
export async function searchKnowledge(
  input: SearchKnowledgeEmbeddingsInput,
): Promise<{ mode: "semantic" | "keyword"; items: KnowledgeEmbeddingHit[] }> {
  if (!hasOpenAiKey()) {
    return {
      mode: "keyword",
      items: await searchKnowledgeKeyword(input),
    };
  }

  return {
    mode: "semantic",
    items: await searchKnowledgeEmbeddings(input),
  };
}
