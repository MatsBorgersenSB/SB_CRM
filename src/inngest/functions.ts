import { inngest } from "./client";
import { AUTHORITATIVE_MARKET_SOURCES } from "@/lib/market-watchers/sources";
import { pullSingleAuthoritativeMarketSource } from "@/lib/market-watchers/pull";

/**
 * Starter durable function. Side-effect free (no DB / M365 calls) so it is safe
 * to deploy. Trigger from the Inngest dev UI with event `crm/healthcheck.requested`.
 *
 * Migration pattern for heavy work (M365 mail sync, tender ingest):
 *   1. Define a new event, e.g. `m365/mail.sync.requested`.
 *   2. Add a function below; wrap each unit of work in `step.run(...)` so it is
 *      retried and memoized independently.
 *   3. Have the existing route/cron `inngest.send(...)` the event instead of
 *      doing the work inline.
 */
export const crmBackgroundHealthcheck = inngest.createFunction(
  {
    id: "crm-background-healthcheck",
    triggers: [{ event: "crm/healthcheck.requested" }],
  },
  async ({ event, step }) => {
    const startedAt = await step.run("record-start", () => new Date().toISOString());

    await step.sleep("settle", "1s");

    const finishedAt = await step.run("record-finish", () => new Date().toISOString());

    return {
      ok: true,
      eventId: event.id ?? null,
      startedAt,
      finishedAt,
    };
  },
);

/**
 * Weekly authoritative market watcher (Mondays 06:15 UTC) — also triggerable
 * manually via event `crm/market-watch.requested`. Each official source runs
 * in its own retryable step; detected updates land in the Market Fact Inbox
 * (never auto-confirmed) and deduplicate via content fingerprint.
 */
export const marketWatchWeekly = inngest.createFunction(
  {
    id: "crm-market-watch-weekly",
    triggers: [
      { cron: "15 6 * * 1" },
      { event: "crm/market-watch.requested" },
    ],
  },
  async ({ step }) => {
    const outcomes = [];
    for (const source of AUTHORITATIVE_MARKET_SOURCES) {
      const outcome = await step.run(`watch-${source.id}`, () =>
        pullSingleAuthoritativeMarketSource(source),
      );
      outcomes.push(outcome);
    }

    return {
      ok: true,
      checked: outcomes.length,
      created: outcomes.filter((o) => o.status === "created").length,
      unchanged: outcomes.filter((o) => o.status === "unchanged").length,
      irrelevant: outcomes.filter((o) => o.status === "irrelevant").length,
      errors: outcomes.filter((o) => o.status === "error").length,
      outcomes,
    };
  },
);

export const functions = [crmBackgroundHealthcheck, marketWatchWeekly];
