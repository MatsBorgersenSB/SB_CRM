import { NextResponse } from "next/server";
import { buildAnalyticsOverview } from "@/lib/analytics/pipeline-analytics";
import { loadAnalyticsDeals } from "@/lib/analytics/load-analytics-deals";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
} from "@/lib/security/session-actor";

/**
 * GET /api/analytics/overview
 * Aggregates win/loss, velocity, and weighted forecast across active/closed deals.
 */
export async function GET(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const { deals, source } = await loadAnalyticsDeals();
    const overview = buildAnalyticsOverview(deals);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "ANALYTICS_VIEWED",
      entityType: "Analytics",
      entityId: "overview",
      ipAddress: clientIpFromRequest(request),
      metadata: {
        dealCount: deals.length,
        source,
        winRatePercent: overview.winLoss.winRatePercent,
        weightedPipelineValue: overview.forecast.weightedPipelineValue,
      },
    });

    return NextResponse.json({
      success: true,
      source,
      ...overview,
    });
  } catch (error) {
    console.error("[analytics/overview]", error);
    return NextResponse.json(
      { error: "Failed to load analytics overview" },
      { status: 500 },
    );
  }
}
