/**
 * pgvector semantic memory for KnowledgeProposal / MarketFact content.
 * Never writes Contact / Company / Opportunity registries.
 */

import "server-only";

import { randomUUID } from "crypto";

import { embed } from "ai";
import { openai } from "@ai-sdk/openai";
import { Prisma } from "@/generated/prisma";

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

/** Visibility for knowledge search — REPs are pinned to owned companies/opportunities. */
export type KnowledgeVisibilityScope = {
  privileged: boolean;
  /** Actor owner ids (cuid and/or numeric SharePoint id). Ignored when privileged. */
  ownerIds?: string[] | null;
};

export type SearchKnowledgeEmbeddingsInput = {
  query: string;
  limit?: number;
  opportunityId?: string | null;
  companyId?: string | null;
  kind?: KnowledgeEmbeddingKind | null;
  visibility?: KnowledgeVisibilityScope | null;
};

function hasOpenAiKey(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function toVectorLiteral(values: readonly number[]): string {
  return `[${values.join(",")}]`;
}

function isPrivilegedVisibility(
  visibility: KnowledgeVisibilityScope | null | undefined,
): boolean {
  // No scope provided → treat as privileged (call site forgot / service path).
  if (!visibility) return true;
  return Boolean(visibility.privileged);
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

async function withKindSourceLock<T>(
  kind: string,
  sourceId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const prisma = getPrisma();
  const lockKey = `${kind}:${sourceId}`;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    return fn(tx);
  });
}

async function deleteKnowledgeEmbeddingRow(
  tx: Prisma.TransactionClient,
  kind: string,
  sourceId: string,
): Promise<void> {
  await tx.$executeRaw`
    DELETE FROM "knowledge_embeddings"
    WHERE "kind" = ${kind} AND "sourceId" = ${sourceId}
  `;
}

async function resolveOwnedScopeIds(ownerIds: string[]): Promise<{
  companyIds: string[];
  opportunityIds: string[];
}> {
  if (ownerIds.length === 0) {
    return { companyIds: [], opportunityIds: [] };
  }
  const prisma = getPrisma();
  const [companies, opportunities] = await Promise.all([
    prisma.company.findMany({
      where: { ownerId: { in: ownerIds } },
      select: { id: true },
    }),
    prisma.opportunity.findMany({
      where: { ownerId: { in: ownerIds } },
      select: { id: true },
    }),
  ]);
  return {
    companyIds: companies.map((row) => row.id),
    opportunityIds: opportunities.map((row) => row.id),
  };
}

function visibilityPredicateSql(
  privileged: boolean,
  companyIds: string[],
  opportunityIds: string[],
): Prisma.Sql {
  if (privileged) return Prisma.sql`TRUE`;

  const parts: Prisma.Sql[] = [
    Prisma.sql`("opportunityId" IS NULL AND "companyId" IS NULL)`,
  ];
  if (opportunityIds.length > 0) {
    parts.push(
      Prisma.sql`"opportunityId" IN (${Prisma.join(opportunityIds)})`,
    );
  }
  if (companyIds.length > 0) {
    parts.push(Prisma.sql`"companyId" IN (${Prisma.join(companyIds)})`);
  }
  return Prisma.sql`(${Prisma.join(parts, " OR ")})`;
}

async function buildVisibilitySql(
  visibility: KnowledgeVisibilityScope | null | undefined,
): Promise<Prisma.Sql> {
  const privileged = isPrivilegedVisibility(visibility);
  if (privileged) return Prisma.sql`TRUE`;
  const ownerIds = (visibility?.ownerIds ?? []).filter(Boolean);
  const scoped = await resolveOwnedScopeIds(ownerIds);
  return visibilityPredicateSql(
    false,
    scoped.companyIds,
    scoped.opportunityIds,
  );
}

/**
 * Upsert a knowledge embedding by (kind, sourceId).
 * Empty normalized content deletes any existing row and returns null.
 * Concurrent upserts are serialized with pg_advisory_xact_lock so a failed
 * insert never leaves a deleted-but-not-replaced embedding.
 */
export async function upsertKnowledgeEmbedding(
  input: UpsertKnowledgeEmbeddingInput,
): Promise<{ id: string } | null> {
  const kind = input.kind.trim();
  const sourceId = input.sourceId.trim();
  if (!kind || !sourceId) return null;

  const content = input.content.trim();
  if (!content) {
    await withKindSourceLock(kind, sourceId, async (tx) => {
      await deleteKnowledgeEmbeddingRow(tx, kind, sourceId);
    });
    return null;
  }

  // Embed outside the lock/transaction so a failed OpenAI call never deletes.
  const embedding = await embedText(content);
  if (!embedding) return null;

  const id = randomUUID();
  const vectorStr = toVectorLiteral(embedding);
  const opportunityId = input.opportunityId?.trim() || null;
  const companyId = input.companyId?.trim() || null;

  await withKindSourceLock(kind, sourceId, async (tx) => {
    await deleteKnowledgeEmbeddingRow(tx, kind, sourceId);
    await tx.$executeRaw`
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
  });

  return { id };
}

async function vectorSearch(
  input: SearchKnowledgeEmbeddingsInput,
  embedding: number[],
): Promise<KnowledgeEmbeddingHit[]> {
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 50);
  const vectorStr = toVectorLiteral(embedding);
  const opportunityId = input.opportunityId?.trim() || null;
  const companyId = input.companyId?.trim() || null;
  const kind = input.kind?.trim() || null;
  const visibilitySql = await buildVisibilitySql(input.visibility);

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
      AND ${visibilitySql}
    ORDER BY "embedding" <=> ${vectorStr}::vector
    LIMIT ${limit}
  `;

  return rows.map((row) => ({
    ...row,
    similarity: Number(row.similarity),
  }));
}

/**
 * Cosine similarity search over knowledge_embeddings.
 * Falls back to keyword search when the OpenAI embedding call fails.
 * Does not select the Unsupported vector column.
 */
export async function searchKnowledgeEmbeddings(
  input: SearchKnowledgeEmbeddingsInput,
): Promise<KnowledgeEmbeddingHit[]> {
  const query = input.query.trim();
  if (!query) return [];

  let embedding: number[] | null = null;
  try {
    embedding = await embedText(query);
  } catch (error) {
    console.warn(
      "[embeddings] search embed failed, falling back to keyword:",
      error instanceof Error ? error.message : error,
    );
    return searchKnowledgeKeyword(input);
  }

  if (!embedding) {
    return searchKnowledgeKeyword(input);
  }

  try {
    return await vectorSearch(input, embedding);
  } catch (error) {
    console.warn(
      "[embeddings] vector search failed, falling back to keyword:",
      error instanceof Error ? error.message : error,
    );
    return searchKnowledgeKeyword(input);
  }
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
  visibility?: KnowledgeVisibilityScope | null;
}): Promise<KnowledgeEmbeddingHit[]> {
  const query = input.query.trim();
  if (!query) return [];

  const limit = Math.min(Math.max(input.limit ?? 8, 1), 50);
  const opportunityId = input.opportunityId?.trim() || null;
  const companyId = input.companyId?.trim() || null;
  const kind = input.kind?.trim() || null;
  const prisma = getPrisma();
  const hits: KnowledgeEmbeddingHit[] = [];

  const privileged = isPrivilegedVisibility(input.visibility);
  const ownerIds = privileged
    ? []
    : (input.visibility?.ownerIds ?? []).filter(Boolean);
  const scoped = privileged
    ? { companyIds: [] as string[], opportunityIds: [] as string[] }
    : await resolveOwnedScopeIds(ownerIds);

  const wantProposals = !kind || kind === "knowledge_proposal";
  const wantFacts = !kind || kind === "market_fact";

  if (wantProposals) {
    const ownershipOr =
      privileged
        ? null
        : [
            ...(scoped.opportunityIds.length
              ? [{ opportunityId: { in: scoped.opportunityIds } }]
              : []),
            ...(scoped.companyIds.length
              ? [{ companyId: { in: scoped.companyIds } }]
              : []),
          ];

    if (privileged || (ownershipOr && ownershipOr.length > 0)) {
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
            ...(ownershipOr ? [{ OR: ownershipOr }] : []),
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

/**
 * Prefer semantic search; fall back to keyword when OPENAI_API_KEY is missing
 * or the embedding / vector path fails.
 */
export async function searchKnowledge(
  input: SearchKnowledgeEmbeddingsInput,
): Promise<{ mode: "semantic" | "keyword"; items: KnowledgeEmbeddingHit[] }> {
  const query = input.query.trim();
  if (!query) {
    return { mode: "keyword", items: [] };
  }

  if (!hasOpenAiKey()) {
    return {
      mode: "keyword",
      items: await searchKnowledgeKeyword(input),
    };
  }

  let embedding: number[] | null = null;
  try {
    embedding = await embedText(query);
  } catch (error) {
    console.warn(
      "[embeddings] search embed failed, falling back to keyword:",
      error instanceof Error ? error.message : error,
    );
    return {
      mode: "keyword",
      items: await searchKnowledgeKeyword(input),
    };
  }

  if (!embedding) {
    return {
      mode: "keyword",
      items: await searchKnowledgeKeyword(input),
    };
  }

  try {
    return {
      mode: "semantic",
      items: await vectorSearch(input, embedding),
    };
  } catch (error) {
    console.warn(
      "[embeddings] vector search failed, falling back to keyword:",
      error instanceof Error ? error.message : error,
    );
    return {
      mode: "keyword",
      items: await searchKnowledgeKeyword(input),
    };
  }
}
