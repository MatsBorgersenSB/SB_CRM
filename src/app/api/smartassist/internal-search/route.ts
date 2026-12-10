import { NextResponse } from "next/server";
import { z } from "zod";

import { searchKnowledge } from "@/lib/ai/embeddings";
import {
  requireSessionActor,
  SessionActorError,
  type SessionActor,
} from "@/lib/security/session-actor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BodySchema = z.object({
  query: z.string().trim().min(1).max(500),
  limit: z.number().int().min(1).max(50).optional(),
  opportunityId: z.string().trim().min(1).optional(),
  companyId: z.string().trim().min(1).optional(),
  kind: z
    .enum([
      "knowledge_proposal",
      "market_fact",
      "opportunity_insight",
      "document_chunk",
    ])
    .optional(),
});

function visibilityForActor(actor: SessionActor) {
  const privileged =
    actor.enterpriseRole === "ADMIN" || actor.enterpriseRole === "MANAGER";
  if (privileged) {
    return { privileged: true as const };
  }
  return {
    privileged: false as const,
    ownerIds: [
      actor.userId,
      ...(actor.numericId != null ? [String(actor.numericId)] : []),
    ],
  };
}

/**
 * Semantic knowledge search over KnowledgeEmbedding.
 * Falls back to keyword search when OPENAI_API_KEY is missing.
 * Scoped to the authenticated session actor's visibility.
 */
export async function POST(request: Request) {
  let actor: SessionActor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "QUERY_REQUIRED", items: [] }, { status: 400 });
  }

  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "QUERY_REQUIRED", items: [], details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { query, limit, opportunityId, companyId, kind } = parsed.data;
  const result = await searchKnowledge({
    query,
    limit,
    opportunityId,
    companyId,
    kind,
    visibility: visibilityForActor(actor),
  });

  return NextResponse.json({
    success: true,
    mode: result.mode,
    count: result.items.length,
    items: result.items.map((item) => ({
      id: item.id,
      kind: item.kind,
      sourceId: item.sourceId,
      opportunityId: item.opportunityId,
      companyId: item.companyId,
      content: item.content,
      similarity: item.similarity,
      createdAt: item.createdAt.toISOString(),
    })),
  });
}
