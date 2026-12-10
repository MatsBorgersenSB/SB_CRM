import { NextResponse } from "next/server";
import { buildDealCommercialBaselineView } from "@/lib/commercial-baseline-engine";
import { sendQuotationPackage } from "@/lib/commercial-package-actions";
import { assertCommercialPackageActionAllowed } from "@/lib/permissions";
import { requireDealAccess } from "@/lib/security/deal-access";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import type { SendQuotationInput } from "@/types/commercial-package-input";
import {
  readLiveActivities,
  readLiveCommercialPackages,
  readLiveCompanies,
  readLivePipelines,
} from "@/lib/prisma-data";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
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

  try {
    const access = await requireDealAccess(actor, id);
    if (access.error) return access.error;
    assertCommercialPackageActionAllowed(role);
    const body = (await request.json()) as SendQuotationInput;

    if (!body.quotationPackageId?.trim() || !body.recipient?.trim()) {
      return NextResponse.json(
        { error: "quotationPackageId and recipient are required" },
        { status: 400 },
      );
    }

    await sendQuotationPackage(id, body.quotationPackageId, body.recipient);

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
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
