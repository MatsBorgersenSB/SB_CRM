import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import {
  clientIpFromRequest,
  logAuditEvent,
} from "@/lib/security/audit-logger";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { CreateContactInput } from "@/types/contact";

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

  if (actor.role === "client_lead") {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to create contacts"),
    );
  }

  const { companyId } = await params;
  const body = (await request.json()) as CreateContactInput;

  try {
    const { companies, contacts } = getServerSharePointServices();
    const company = await companies.getById(companyId).catch(() => null);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const contactOwner = await resolveActorAccountOwner(actor, body.ContactOwner);
    const contact = await contacts.create({
      ...body,
      ContactOwner: contactOwner,
      Company: { CompanyID: companyId },
    });

    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "CONTACT_CREATED",
      entityType: "Contact",
      entityId: contact.ContactID,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        companyId,
        title: contact.Title,
        owner: contactOwner.Title,
        ownerId: contactOwner.Id,
      },
    });

    return NextResponse.json(contact, { status: 201 });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
