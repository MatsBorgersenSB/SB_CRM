import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { canManageOpportunityStakeholders } from "@/lib/permissions";
import { linkCompanyToPipeline, resolveCompanyForSmartDocs } from "@/lib/pipeline-db";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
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

  const { companyId } = await params;

  if (!canManageOpportunityStakeholders(actor.role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden(
        "You cannot link opportunities for this company",
      ),
    );
  }

  try {
    const body = (await request.json()) as { pipelineId?: string };
    const pipelineId = body.pipelineId?.trim();
    if (!pipelineId) {
      return NextResponse.json({ error: "pipelineId is required" }, { status: 400 });
    }

    const company = await resolveCompanyForSmartDocs(companyId);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updated = await linkCompanyToPipeline(company.CompanyID, pipelineId);
    return NextResponse.json({ company: updated });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
