import { NextResponse } from "next/server";
import { assertCronAuthorized } from "@/lib/cron-auth";
import { pullAuthoritativeMarketUpdates } from "@/lib/market-watchers/pull";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduled watcher for narrow Nordic & EU pyrolysis/biochar official sources.
 * Every detected update lands in the Market Fact Inbox (never auto-confirmed).
 * Protected by CRON_SECRET (Bearer or x-cron-secret).
 */
async function runMarketWatch() {
  const summary = await pullAuthoritativeMarketUpdates();
  return NextResponse.json({
    ok: true,
    ...summary,
  });
}

export async function GET(request: Request) {
  const denied = assertCronAuthorized(request);
  if (denied) return denied;

  try {
    return await runMarketWatch();
  } catch (error) {
    console.error("[cron market-watch GET]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Market watch failed" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const denied = assertCronAuthorized(request);
  if (denied) return denied;

  try {
    return await runMarketWatch();
  } catch (error) {
    console.error("[cron market-watch POST]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Market watch failed" },
      { status: 500 },
    );
  }
}
