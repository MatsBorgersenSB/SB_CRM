import { NextResponse } from "next/server";
import { buildDealCommercialBaselineView } from "@/lib/commercial-baseline-engine";
import {
  readLiveActivities,
  readLiveCommercialPackages,
  readLiveCompanies,
  readLivePipelines,
} from "@/lib/prisma-data";
import { requireDealAccess } from "@/lib/security/deal-access";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { id } = await params;
  const access = await requireDealAccess(actor, id);
  if (access.error) return access.error;

  const [pipelines, packages, activities, companies] = await Promise.all([
    readLivePipelines(),
    readLiveCommercialPackages(),
    readLiveActivities(),
    readLiveCompanies(),
  ]);

  const pipeline = pipelines.find((row) => row.id === id);
  if (!pipeline) {
    return NextResponse.json({ error: "Deal not found" }, { status: 404 });
  }

  const view = buildDealCommercialBaselineView(
    pipeline,
    packages,
    activities,
    companies,
  );

  return NextResponse.json(view);
}
