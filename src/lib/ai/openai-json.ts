/**
 * FS-021 — Guarded OpenAI-compatible JSON call. Shared by the SmartAssist
 * extractors that still use chat/completions. Routes through the token-economy
 * budget gate + usage meter with priced models (MED-03).
 */

import { prismaLlmSpendStore } from "./llm-budget-store";
import {
  ResultCache,
  attachPersistentSpendStore,
  cacheKey,
  computeCost,
  estimateTokens,
  usageLedger,
} from "./token-economy";

attachPersistentSpendStore(prismaLlmSpendStore);

const cache = new ResultCache<string>();

export type OpenAiJsonRequest = {
  task: string;
  system: string;
  user: string;
  model: string;
  timeoutMs?: number;
};

/** Returns the raw JSON text from the model, or null when unavailable/blocked/failed. */
export async function openAiJsonText(request: OpenAiJsonRequest): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
  const { task, model } = request;
  const blank = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: null };

  const key = cacheKey(task, model, request.system, request.user);
  const hit = cache.get(key);
  if (hit !== undefined) {
    usageLedger.record({ task, model, ...blank, costUsd: 0, kind: "cache" });
    return hit;
  }

  const estimatedInput = estimateTokens(request.system + request.user);
  const gate = await usageLedger.gate(model, estimatedInput);
  if (!gate.ok) {
    usageLedger.record({ task, model, ...blank, kind: "blocked" });
    console.warn("[ai/openai-json] blocked", { task, model, reason: gate.reason });
    return null;
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
    }),
    signal: AbortSignal.timeout(request.timeoutMs ?? 20_000),
  });
  if (!response.ok) return null;

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const usage = {
    inputTokens: payload.usage?.prompt_tokens ?? 0,
    outputTokens: payload.usage?.completion_tokens ?? 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
  };
  const costUsd = computeCost(model, usage);
  usageLedger.record({
    task,
    model,
    ...usage,
    costUsd,
    kind: "call",
  });

  const content = payload.choices?.[0]?.message?.content?.trim();
  if (!content) return null;
  cache.set(key, content);
  return content;
}
