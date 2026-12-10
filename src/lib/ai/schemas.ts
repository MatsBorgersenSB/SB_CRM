/**
 * Canonical Zod schemas for structured LLM outputs.
 * AI workers validate against these before writing KnowledgeProposalRecord /
 * MarketFactRecord / OpportunityInsight rows. Never invent past a failed parse.
 */

import { z } from "zod";

import {
  KNOWLEDGE_CONFIDENCE,
  KNOWLEDGE_TYPES,
} from "@/lib/ai/knowledge-proposal";

export const KnowledgeTypeSchema = z.enum(KNOWLEDGE_TYPES);
export const KnowledgeConfidenceSchema = z.enum(KNOWLEDGE_CONFIDENCE);

/** Single knowledge proposal item (FS-021). Source metadata is attached by the caller. */
export const KnowledgeProposalSchema = z.object({
  type: KnowledgeTypeSchema,
  statement: z.string().trim().min(1).max(800),
  impact: z.string().trim().min(1).max(800),
  evidence: z.string().trim().min(1).max(1200),
  confidence: KnowledgeConfidenceSchema,
  ownerHint: z.string().trim().max(200).nullable().optional().default(null),
  dueHint: z.string().trim().max(200).nullable().optional().default(null),
});

export type KnowledgeProposalOutput = z.infer<typeof KnowledgeProposalSchema>;

/** Batch wrapper used when the model returns multiple proposals in one call. */
export const KnowledgeProposalBatchSchema = z.object({
  summary: z.string().trim().max(2000).optional().default(""),
  items: z.array(KnowledgeProposalSchema).max(20),
});

export type KnowledgeProposalBatchOutput = z.infer<
  typeof KnowledgeProposalBatchSchema
>;

export const MarketPlaceIdSchema = z.enum([
  "europe",
  "nordics",
  "denmark",
  "sweden",
  "norway",
]);

export const MarketFactOfferImplicationSchema = z.enum([
  "paid_feasibility",
  "engineering",
  "machinery",
  "watch",
]);

/**
 * Market intelligence candidate destined for MarketFactRecord inbox
 * (decision stays null until a human confirms or dismisses).
 */
export const MarketFactSchema = z.object({
  title: z.string().trim().min(1).max(180),
  placeId: MarketPlaceIdSchema.default("europe"),
  subjects: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
  dealTerms: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  statement: z.string().trim().min(1).max(1400),
  offerLine: z.string().trim().min(1).max(500),
  qualificationQuestion: z
    .string()
    .trim()
    .max(400)
    .nullable()
    .optional()
    .default(null),
  offerImplication: MarketFactOfferImplicationSchema.nullable()
    .optional()
    .default(null),
  deadlineDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  windowLabel: z.string().trim().max(120).nullable().optional().default(null),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  source: z.string().trim().min(1).max(300),
  /**
   * Absolute http(s) only. Invalid / non-http(s) values become null
   * (callers may substitute the scrape URL).
   */
  sourceUrl: z
    .string()
    .trim()
    .max(600)
    .nullable()
    .optional()
    .default(null)
    .transform((value) => {
      if (!value) return null;
      try {
        const parsed = new URL(value);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return null;
        }
        return parsed.toString();
      } catch {
        return null;
      }
    }),
});

export type MarketFactOutput = z.infer<typeof MarketFactSchema>;

export const OpportunityInsightTypeSchema = z.enum([
  "stakeholder_risk",
  "relationship_gap",
  "activity_stagnation",
  "next_best_action",
]);

/**
 * Opportunity operating insight. Persist only after human review when the
 * insight would change CRM registries; otherwise store as KnowledgeProposal.
 */
export const OpportunityInsightSchema = z.object({
  type: OpportunityInsightTypeSchema,
  observation: z.string().trim().min(1).max(1200),
  reasoning: z.string().trim().min(1).max(1200),
  recommendation: z.string().trim().min(1).max(1200),
  expectedOutcome: z.string().trim().max(800).nullable().optional().default(null),
  confidence: z.number().int().min(0).max(100).nullable().optional().default(null),
});

export const OpportunityInsightBatchSchema = z.object({
  insights: z.array(OpportunityInsightSchema).max(10),
});

export type OpportunityInsightOutput = z.infer<typeof OpportunityInsightSchema>;

/** Convert a Zod schema into an Anthropic tool `input_schema` object. */
export function zodToToolSchema(
  schema: z.ZodType,
): Record<string, unknown> {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  const rest = { ...json };
  delete rest.$schema;
  return rest;
}
