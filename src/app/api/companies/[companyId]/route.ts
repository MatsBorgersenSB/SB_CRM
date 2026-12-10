import { NextResponse } from "next/server";
import { accountOwnerChanged, ownerIdFromPerson } from "@/lib/company-owner";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import { canDeleteCompany } from "@/lib/permissions";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import {
  actorCanAccessResource,
  canPerformHighPrivilegeAction,
} from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
  type SessionActor,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { UpdateCompanyInput } from "@/services/sharepoint/repositories/local/local-companies.repository";

async function requireActor() {
  try {
    return await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}

function forbiddenIfNoAccess(actor: SessionActor, ownerId: string | number | null | undefined) {
  if (!actorCanAccessResource(actor, ownerId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { companyId } = await params;

  try {
    const { companies } = getServerSharePointServices();
    const company = await companies.getById(companyId);
    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(company.AccountOwner));
    if (denied) return denied;
    return NextResponse.json(company);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { companyId } = await params;
  const body = (await request.json()) as UpdateCompanyInput;

  try {
    const { companies } = getServerSharePointServices();
    const existing = await companies.getById(companyId).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(existing.AccountOwner));
    if (denied) return denied;

    // Fail closed on owner reassignment: only ADMIN/MANAGER may set AccountOwner;
    // REPs cannot spoof ownership via the body.
    if (body.AccountOwner !== undefined) {
      body.AccountOwner = await resolveActorAccountOwner(actor, body.AccountOwner);
    }

    const updated = await companies.update(companyId, body);

    if (
      existing &&
      body.AccountOwner !== undefined &&
      accountOwnerChanged(existing.AccountOwner, updated.AccountOwner)
    ) {
      await logAuditEvent({
        ...sessionActorToAuditInput(actor),
        action: "COMPANY_OWNER_CHANGED",
        entityType: "Company",
        entityId: companyId,
        ipAddress: clientIpFromRequest(request),
        metadata: {
          from: existing.AccountOwner?.Title ?? null,
          fromId: existing.AccountOwner?.Id ?? null,
          to: updated.AccountOwner?.Title ?? null,
          toId: updated.AccountOwner?.Id ?? null,
        },
      });
    }

    return NextResponse.json(updated);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { companyId } = await params;

  // FS-013: high-privilege delete — enterprise ADMIN only (session-backed).
  if (
    actor.enterpriseRole !== "ADMIN" ||
    !canPerformHighPrivilegeAction({ role: actor.role }) ||
    !canDeleteCompany(actor.role)
  ) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Only ADMIN can delete companies"),
    );
  }

  try {
    const { companies } = getServerSharePointServices();
    await companies.delete(companyId);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "COMPANY_DELETED",
      entityType: "Company",
      entityId: companyId,
      ipAddress: clientIpFromRequest(request),
      metadata: { privileged: true },
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
