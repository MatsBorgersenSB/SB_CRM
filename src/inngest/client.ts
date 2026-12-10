import { Inngest } from "inngest";

const isProduction = process.env.NODE_ENV === "production";
const phase = process.env.NEXT_PHASE?.trim();
const isNextProductionBuild =
  phase === "phase-production-build" ||
  phase === "phase-export" ||
  process.env.npm_lifecycle_event === "build";

if (
  isProduction &&
  !isNextProductionBuild &&
  !process.env.INNGEST_SIGNING_KEY?.trim()
) {
  throw new Error(
    "INNGEST_SIGNING_KEY is required in production so /api/inngest cannot skip signature verification.",
  );
}

/**
 * Shared Inngest client for SmartCRM background work.
 * Served at `/api/inngest` (see `src/app/api/inngest/route.ts`).
 * Local dev: `npx inngest-cli@latest dev`.
 *
 * Pin `isDev` from NODE_ENV so a stray INNGEST_DEV env var cannot disable
 * signature verification in production.
 */
export const inngest = new Inngest({
  id: "sb-crm",
  isDev: !isProduction,
});
