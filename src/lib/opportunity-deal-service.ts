/**
 * MED-02 — Canonical opportunity/deal write & read path.
 * `/api/opportunities` is the product surface; `/api/deals` and `/api/pipelines`
 * are thin wrappers that call these helpers so RBAC, validation, and side effects
 * cannot diverge.
 */
import "server-only";

import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { prismaLiveOpportunityWhere } from "@/lib/demo-seed-markers";
import { scheduleOpportunitySharePointFolderProvision } from "@/lib/m365/provision-opportunity-folder";
import {
  assertPipelinePatchAllowed,
  canCreateOpportunity,
  canDeleteOpportunity,
} from "@/lib/permissions";
import { getPrisma } from "@/lib/prisma";
import { projectWonGateResponse } from "@/lib/project-won-gate";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import {
  actorCanAccessResource,
  canUpdateDealStage,
  resolvePinnedOwnerId,
} from "@/lib/security/rbac";
import {
  sessionActorToAuditInput,
  type SessionActor,
} from "@/lib/security/session-actor";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import {
  parsePageRequest,
  sharePointErrorResponse,
} from "@/services/sharepoint/server/api-utils";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type {
  CreateDealInput,
  CreateOpportunityInput,
  Deal,
  UpdateDealInput,
} from "@/types/deal";
import type { SharePointPerson } from "@/types/company";
import type { OpportunityStage } from "@/generated/prisma";

const OPPORTUNITY_STAGES = new Set<string>([
  "prospecting",
  "qualification",
  "discovery",
  "proposal",
  "negotiation",
  "commitment",
  "closed_won",
  "closed_lost",
]);

export type CreatePrismaOpportunityBody = {
  title?: string;
  name?: string;
  companyId?: string;
  companyName?: string;
  value?: number | null;
  stage?: string;
  ownerId?: string;
  currency?: string;
  description?: string;
};

function isPrivileged(actor: SessionActor): boolean {
  return actor.enterpriseRole === "ADMIN" || actor.enterpriseRole === "MANAGER";
}

function actorAsOpportunityOwner(actor: SessionActor): SharePointPerson | null {
  if (actor.numericId == null) return null;
  return {
    Id: actor.numericId,
    Title: actor.name ?? actor.email,
    Email: actor.email,
  };
}

function scopeDeals(actor: SessionActor, items: Deal[]): Deal[] {
  if (isPrivileged(actor)) return items;
  return items.filter((deal) =>
    actorCanAccessResource(actor, ownerIdFromPerson(deal.opportunityOwner)),
  );
}

function resolveStage(raw: string | undefined): OpportunityStage {
  if (raw && OPPORTUNITY_STAGES.has(raw)) {
    return raw as OpportunityStage;
  }
  return "prospecting";
}

/** List SharePoint/registry deals with ownership scoping (deals + pipelines). */
export async function listDealsResponse(
  actor: SessionActor,
  request: Request,
): Promise<NextResponse> {
  try {
    const { deals } = getServerSharePointServices();
    const page = parsePageRequest(request);
    const result = await deals.list(page);
    const scopedItems = scopeDeals(actor, result.items);

    if (page.pageSize || page.skipToken) {
      return NextResponse.json({ ...result, items: scopedItems });
    }

    return NextResponse.json(scopedItems);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

/** Create via SharePoint/registry deal path (CreateOpportunityInput). */
export async function createDealResponse(
  actor: SessionActor,
  request: Request,
): Promise<NextResponse> {
  if (!canCreateOpportunity(actor.role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to create opportunities"),
    );
  }

  try {
    const { deals } = getServerSharePointServices();
    const body = (await request.json()) as CreateDealInput | CreateOpportunityInput;

    let createBody: CreateDealInput | CreateOpportunityInput = body;
    if (!isPrivileged(actor) && body && typeof body === "object") {
      const pinnedOwner = actorAsOpportunityOwner(actor);
      createBody = {
        ...(body as CreateDealInput),
        opportunityOwner: pinnedOwner,
      };
    }

    const created = await deals.create(createBody);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "DEAL_CREATED",
      entityType: "Deal",
      entityId: created.id,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        assetName: created.assetName,
        status: created.status,
      },
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function getDealResponse(
  actor: SessionActor,
  id: string,
): Promise<NextResponse> {
  try {
    const { deals } = getServerSharePointServices();
    const deal = await deals.getById(id);
    if (!actorCanAccessResource(actor, ownerIdFromPerson(deal.opportunityOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json(deal);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export type UpdateDealOptions = {
  entityType?: "Deal" | "Opportunity";
  source?: string;
  /** When true, treat salesStageId changes as stage changes too (opportunities). */
  trackSalesStage?: boolean;
};

export async function updateDealResponse(
  actor: SessionActor,
  request: Request,
  id: string,
  options: UpdateDealOptions = {},
): Promise<NextResponse> {
  if (!canUpdateDealStage({ role: actor.role })) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to update opportunity"),
    );
  }

  try {
    const raw = (await request.json()) as UpdateDealInput & {
      stageReason?: string;
    };
    const { stageReason: rawReason, ...body } = raw;
    const stageReason =
      typeof rawReason === "string" ? rawReason.trim().slice(0, 500) || null : null;

    assertPipelinePatchAllowed(actor.role, body);
    const { deals } = getServerSharePointServices();
    const before = await deals.getById(id).catch(() => null);
    if (!before) {
      return NextResponse.json({ error: "Opportunity not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(before.opportunityOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const blocked = projectWonGateResponse(before, body);
    if (blocked) return blocked;
    const updated = await deals.update(id, body);

    const stageChanged =
      (options.trackSalesStage === true &&
        body.salesStageId !== undefined &&
        before.salesStageId !== updated.salesStageId) ||
      (body.status !== undefined && before.status !== updated.status);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: stageChanged ? "STAGE_CHANGED" : "DEAL_UPDATED",
      entityType: options.entityType ?? "Opportunity",
      entityId: id,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        fields: Object.keys(body),
        ...(options.source ? { source: options.source } : {}),
        ...(stageChanged
          ? {
              previousStatus: before.status ?? null,
              newStatus: updated.status,
              ...(options.trackSalesStage
                ? {
                    previousStage: before.salesStageId ?? null,
                    newStage: updated.salesStageId ?? null,
                  }
                : {}),
              ...(stageReason ? { reason: stageReason } : {}),
            }
          : {}),
      },
    });

    return NextResponse.json({
      ...updated,
      syncedAt: new Date().toISOString(),
    });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function deleteDealResponse(
  actor: SessionActor,
  request: Request,
  id: string,
): Promise<NextResponse> {
  if (!canDeleteOpportunity(actor.role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to delete opportunities"),
    );
  }

  try {
    const { deals } = getServerSharePointServices();
    const existing = await deals.getById(id).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(existing.opportunityOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await deals.delete(id);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "DEAL_DELETED",
      entityType: "Deal",
      entityId: id,
      ipAddress: clientIpFromRequest(request),
      metadata: { privileged: true },
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

/** Canonical Prisma opportunity list (ownership-filtered). */
export async function listPrismaOpportunitiesResponse(
  actor: SessionActor,
  request: Request,
): Promise<NextResponse> {
  try {
    const prisma = getPrisma();
    const url = new URL(request.url);
    const companyId = url.searchParams.get("companyId")?.trim();
    const take = Math.min(
      Number(url.searchParams.get("take") ?? "50") || 50,
      200,
    );

    const ownerFilter = isPrivileged(actor)
      ? {}
      : {
          OR: [
            { ownerId: actor.userId },
            ...(actor.numericId != null
              ? [{ ownerId: String(actor.numericId) }]
              : []),
          ],
        };

    const opportunities = await prisma.opportunity.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        ...ownerFilter,
        AND: prismaLiveOpportunityWhere.AND,
      },
      orderBy: { updatedAt: "desc" },
      take,
      include: {
        company: { select: { id: true, name: true, code: true } },
      },
    });

    return NextResponse.json(opportunities);
  } catch (error) {
    console.error("[opportunity-deal-service] list failed", error);
    return NextResponse.json(
      {
        error: "Failed to list opportunities",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

/** Canonical Prisma opportunity create + SharePoint folder provision. */
export async function createPrismaOpportunityResponse(
  actor: SessionActor,
  request: Request,
): Promise<NextResponse> {
  if (!canCreateOpportunity(actor.role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to create opportunities"),
    );
  }

  let body: CreatePrismaOpportunityBody;
  try {
    body = (await request.json()) as CreatePrismaOpportunityBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const title = (body.title ?? body.name ?? "").trim();
  const companyId = (body.companyId ?? "").trim();
  if (!title) {
    return NextResponse.json({ error: "title (or name) is required" }, { status: 400 });
  }
  if (!companyId) {
    return NextResponse.json({ error: "companyId is required" }, { status: 400 });
  }

  const ownerId = resolvePinnedOwnerId(actor, body.ownerId);

  try {
    const prisma = getPrisma();

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true },
    });
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const companyName =
      (body.companyName ?? "").trim() || company.name || "General Clients";

    const opportunity = await prisma.opportunity.create({
      data: {
        name: title,
        companyId: company.id,
        ownerId,
        value: typeof body.value === "number" ? body.value : null,
        stage: resolveStage(body.stage),
        currency: body.currency?.trim() || "USD",
        description: body.description?.trim() || null,
      },
    });

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "DEAL_CREATED",
      entityType: "Opportunity",
      entityId: opportunity.id,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        name: opportunity.name,
        companyId: opportunity.companyId,
        stage: opportunity.stage,
      },
    });

    scheduleOpportunitySharePointFolderProvision({
      opportunityId: opportunity.id,
      companyName,
      opportunityTitle: title,
    });

    return NextResponse.json(
      { success: true, opportunity },
      { status: 201 },
    );
  } catch (error) {
    console.error("[opportunity-deal-service] create failed", error);
    return NextResponse.json(
      {
        error: "Failed to create opportunity",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
