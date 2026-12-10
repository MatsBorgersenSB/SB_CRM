import { NextResponse } from "next/server";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { canUploadSmartDocs } from "@/lib/permissions";
import { readMarketFacts } from "@/lib/market-facts-data";
import { pullAuthoritativeMarketUpdates } from "@/lib/market-watchers/pull";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/market-facts/watch
 * Manual trigger for authorized users on /growth/market-intelligence to check
 * narrow Nordic/EU official policy/funding sources into the Market Fact Inbox.
 */
export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const role = actor.role;
  if (!canUploadSmartDocs(role) && role !== "admin") {
    return NextResponse.json(
      { error: "You cannot run market watchers with this role" },
      { status: 403 },
    );
  }

  try {
    const summary = await pullAuthoritativeMarketUpdates();
    const facts = await readMarketFacts();
    return NextResponse.json({ summary, facts });
  } catch (error) {
    console.warn(
      "[market-facts/watch] failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Could not check official sources right now" },
      { status: 500 },
    );
  }
}
