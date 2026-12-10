import { NextResponse } from "next/server";
import { canDeleteSmartDoc, canUploadSmartDocs } from "@/lib/permissions";
import { getPrisma } from "@/lib/prisma";
import { deleteSmartDoc } from "@/lib/smartdoc-delete";
import { patchSmartDocOptionalLinks } from "@/lib/smartdoc-optional-links";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
  type SessionActor,
} from "@/lib/security/session-actor";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";

async function forbidIfOwnedDocInaccessible(
  actor: SessionActor,
  documentId: string,
) {
  const doc = await getPrisma().documentRecord.findUnique({
    where: { id: documentId },
    include: {
      opportunity: { select: { ownerId: true } },
      company: { select: { ownerId: true } },
    },
  });
  const ownerId = doc?.opportunity?.ownerId ?? doc?.company?.ownerId ?? null;
  if (ownerId != null && ownerId !== "" && !actorCanAccessResource(actor, ownerId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  const { documentId } = await params;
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
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to update document links"),
    );
  }

  const decoded = decodeURIComponent(documentId ?? "").trim();
  if (!decoded) {
    return NextResponse.json({ error: "Document id is required" }, { status: 400 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    LinkedDealId?: string | null;
    LinkedProjectId?: string | null;
  };

  if (body.LinkedDealId === undefined && body.LinkedProjectId === undefined) {
    return NextResponse.json(
      { error: "LinkedDealId or LinkedProjectId is required" },
      { status: 400 },
    );
  }

  const denied = await forbidIfOwnedDocInaccessible(actor, decoded);
  if (denied) return denied;

  try {
    const document = await patchSmartDocOptionalLinks(decoded, {
      LinkedDealId: body.LinkedDealId,
      LinkedProjectId: body.LinkedProjectId,
    });

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "SMARTDOC_LINKS_UPDATED",
      entityType: "SmartDoc",
      entityId: decoded,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        LinkedDealId: body.LinkedDealId ?? null,
        LinkedProjectId: body.LinkedProjectId ?? null,
      },
    });

    return NextResponse.json({ document });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update links";
    if (/not found/i.test(message)) {
      return sharePointErrorResponse(
        SharePointServiceError.notFound("SmartDoc", decoded),
      );
    }
    if (/company-owned/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 400 });
    }
    return sharePointErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  const { documentId } = await params;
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

  if (!canDeleteSmartDoc(role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to delete documents"),
    );
  }

  const decoded = decodeURIComponent(documentId ?? "").trim();
  if (!decoded) {
    return NextResponse.json({ error: "Document id is required" }, { status: 400 });
  }

  const denied = await forbidIfOwnedDocInaccessible(actor, decoded);
  if (denied) return denied;

  try {
    const deleted = await deleteSmartDoc(decoded);

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "SMARTDOC_DELETED",
      entityType: "SmartDoc",
      entityId: deleted.documentId,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        privileged: true,
        prismaDeleted: deleted.prismaDeleted,
        sharePointDeleted: deleted.sharePointDeleted,
        fileName: deleted.libraryRecord?.FileLeafRef,
      },
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404 || /not found/i.test(error instanceof Error ? error.message : "")) {
      return sharePointErrorResponse(
        SharePointServiceError.notFound("SmartDoc", decoded),
      );
    }
    return sharePointErrorResponse(error);
  }
}
