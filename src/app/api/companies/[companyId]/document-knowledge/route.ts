import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { canUploadSmartDocs } from "@/lib/permissions";
import {
  applyDocumentKnowledgeDecision,
  type DocumentKnowledgeDecision,
} from "@/lib/company-document-knowledge";
import {
  loadCompanyDocumentKnowledge,
  saveCompanyDocumentKnowledge,
} from "@/lib/company-document-knowledge-data";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";

async function requireCompanyActor(companyId: string) {
  const actor = await requireSessionActor();
  const { companies } = getServerSharePointServices();
  const company = await companies.getById(companyId).catch(() => null);
  if (!company) {
    return { error: NextResponse.json({ error: "Company not found" }, { status: 404 }) };
  }
  if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { actor, company };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  try {
    const gate = await requireCompanyActor(companyId);
    if ("error" in gate) return gate.error;
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const state = await loadCompanyDocumentKnowledge(companyId);
  return NextResponse.json({ state });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  let actor;
  try {
    const gate = await requireCompanyActor(companyId);
    if ("error" in gate) return gate.error;
    actor = gate.actor;
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  if (!canUploadSmartDocs(actor.role)) {
    return NextResponse.json(
      { error: "You cannot confirm document knowledge for this company" },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    claimId?: unknown;
    decision?: unknown;
  } | null;

  const claimId = typeof body?.claimId === "string" ? body.claimId.trim() : "";
  const decision = body?.decision;
  if (
    !claimId ||
    (decision !== "confirmed" && decision !== "dismissed")
  ) {
    return NextResponse.json(
      { error: "claimId and decision (confirmed | dismissed) are required" },
      { status: 400 },
    );
  }

  try {
    const current = await loadCompanyDocumentKnowledge(companyId);
    const next = applyDocumentKnowledgeDecision(
      current,
      claimId,
      decision as DocumentKnowledgeDecision,
    );
    const state = await saveCompanyDocumentKnowledge(companyId, next);
    return NextResponse.json({ state });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    console.warn(
      "[document-knowledge] save failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not save decision" }, { status: 500 });
  }
}
