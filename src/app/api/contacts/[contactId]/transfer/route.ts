import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import {
  executeContactTransfer,
  previewContactTransfer,
} from "@/lib/contact-lifecycle-actions";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { TransferContactInput } from "@/types/contact-lifecycle";

type RouteContext = { params: Promise<{ contactId: string }> };

export async function POST(request: Request, context: RouteContext) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { contactId } = await context.params;

  let body: TransferContactInput & { preview?: boolean };
  try {
    body = (await request.json()) as TransferContactInput & { preview?: boolean };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.targetCompanyId) {
    return NextResponse.json({ error: "targetCompanyId is required" }, { status: 400 });
  }

  try {
    const { contacts, companies } = getServerSharePointServices();
    const [contact, targetCompany] = await Promise.all([
      contacts.getById(contactId).catch(() => null),
      companies.getById(body.targetCompanyId).catch(() => null),
    ]);
    if (!contact) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }
    if (!targetCompany) {
      return NextResponse.json({ error: "Target company not found" }, { status: 404 });
    }

    if (
      !actorCanAccessResource(actor, ownerIdFromPerson(contact.ContactOwner)) ||
      !actorCanAccessResource(actor, ownerIdFromPerson(targetCompany.AccountOwner))
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (body.preview) {
      const preview = await previewContactTransfer(contactId, body.targetCompanyId);
      return NextResponse.json({ preview });
    }

    const updated = await executeContactTransfer(contactId, body);
    return NextResponse.json({ contact: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Transfer failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
