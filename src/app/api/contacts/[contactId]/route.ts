import { NextResponse } from "next/server";
import { accountOwnerChanged, ownerIdFromPerson } from "@/lib/company-owner";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import { canDeleteContact } from "@/lib/permissions";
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
import type { UpdateContactInput } from "@/types/contact";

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
  { params }: { params: Promise<{ contactId: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { contactId } = await params;

  try {
    const { contacts } = getServerSharePointServices();
    const contact = await contacts.getById(contactId);
    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(contact.ContactOwner));
    if (denied) return denied;
    return NextResponse.json(contact);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ contactId: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { contactId } = await params;
  const body = (await request.json()) as UpdateContactInput;

  try {
    const { contacts } = getServerSharePointServices();
    const existing = await contacts.getById(contactId).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }

    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(existing.ContactOwner));
    if (denied) return denied;

    if (body.ContactOwner !== undefined) {
      body.ContactOwner = await resolveActorAccountOwner(actor, body.ContactOwner);
    }

    const updated = await contacts.update(contactId, body);

    if (
      existing &&
      body.ContactOwner !== undefined &&
      accountOwnerChanged(existing.ContactOwner, updated.ContactOwner)
    ) {
      await logAuditEvent({
        ...sessionActorToAuditInput(actor),
        action: "CONTACT_OWNER_CHANGED",
        entityType: "Contact",
        entityId: contactId,
        ipAddress: clientIpFromRequest(request),
        metadata: {
          from: existing.ContactOwner?.Title ?? null,
          fromId: existing.ContactOwner?.Id ?? null,
          to: updated.ContactOwner?.Title ?? null,
          toId: updated.ContactOwner?.Id ?? null,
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
  { params }: { params: Promise<{ contactId: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { contactId } = await params;

  // FS-013: high-privilege delete — enterprise ADMIN only (session-backed).
  if (
    actor.enterpriseRole !== "ADMIN" ||
    !canPerformHighPrivilegeAction({ role: actor.role }) ||
    !canDeleteContact(actor.role)
  ) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Only ADMIN can delete contacts"),
    );
  }

  try {
    const { contacts } = getServerSharePointServices();
    await contacts.delete(contactId);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "CONTACT_DELETED",
      entityType: "Contact",
      entityId: contactId,
      ipAddress: clientIpFromRequest(request),
      metadata: { privileged: true },
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
