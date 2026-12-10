import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { EditableContactField, UpdateContactInput } from "@/types/contact";

function contactCompanyId(contact: {
  Company?: { CompanyID?: string; Id?: number; Title?: string } | null;
}): string | null {
  const company = contact.Company;
  if (!company) return null;
  if ("CompanyID" in company && typeof company.CompanyID === "string" && company.CompanyID.trim()) {
    return company.CompanyID.trim();
  }
  if ("Id" in company && typeof company.Id === "number") {
    return String(company.Id);
  }
  return null;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ companyId: string; contactId: string }> },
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

  const { companyId, contactId } = await params;
  const body = (await request.json()) as Partial<Pick<UpdateContactInput, EditableContactField>>;

  try {
    const { contacts } = getServerSharePointServices();
    const existing = await contacts.getById(contactId).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }

    const boundCompanyId = contactCompanyId(existing);
    if (boundCompanyId && boundCompanyId !== companyId) {
      return NextResponse.json(
        { error: "Contact does not belong to this company" },
        { status: 404 },
      );
    }

    if (!actorCanAccessResource(actor, ownerIdFromPerson(existing.ContactOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updated = await contacts.update(contactId, body);
    return NextResponse.json(updated);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
