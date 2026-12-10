/**
 * MED-03 — Postgres-backed LLM spend rollups (calendar day / month, UTC).
 * Atomic increments so concurrent serverless instances share one budget.
 */
import "server-only";

import { getPrisma, isPrismaConnectionError } from "@/lib/prisma";

export function dayPeriodKey(atMs: number = Date.now()): string {
  return `day:${new Date(atMs).toISOString().slice(0, 10)}`;
}

export function monthPeriodKey(atMs: number = Date.now()): string {
  return `month:${new Date(atMs).toISOString().slice(0, 7)}`;
}

export type LlmSpendStore = {
  addSpend(costUsd: number, atMs?: number): Promise<void>;
  daySpend(atMs?: number): Promise<number>;
  monthSpend(atMs?: number): Promise<number>;
};

async function readSpend(periodKey: string): Promise<number> {
  try {
    const prisma = getPrisma();
    const row = await prisma.llmBudgetSpend.findUnique({
      where: { periodKey },
      select: { spendUsd: true },
    });
    return row?.spendUsd ?? 0;
  } catch (error) {
    if (isPrismaConnectionError(error)) return 0;
    console.warn(
      "[llm-budget-store] read failed",
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}

export const prismaLlmSpendStore: LlmSpendStore = {
  async addSpend(costUsd: number, atMs = Date.now()): Promise<void> {
    if (!(costUsd > 0) || !Number.isFinite(costUsd)) return;
    try {
      const prisma = getPrisma();
      const dayKey = dayPeriodKey(atMs);
      const monthKey = monthPeriodKey(atMs);
      await Promise.all([
        prisma.llmBudgetSpend.upsert({
          where: { periodKey: dayKey },
          create: { periodKey: dayKey, spendUsd: costUsd },
          update: { spendUsd: { increment: costUsd } },
        }),
        prisma.llmBudgetSpend.upsert({
          where: { periodKey: monthKey },
          create: { periodKey: monthKey, spendUsd: costUsd },
          update: { spendUsd: { increment: costUsd } },
        }),
      ]);
    } catch (error) {
      if (isPrismaConnectionError(error)) return;
      console.warn(
        "[llm-budget-store] increment failed",
        error instanceof Error ? error.message : error,
      );
    }
  },

  daySpend(atMs = Date.now()) {
    return readSpend(dayPeriodKey(atMs));
  },

  monthSpend(atMs = Date.now()) {
    return readSpend(monthPeriodKey(atMs));
  },
};
