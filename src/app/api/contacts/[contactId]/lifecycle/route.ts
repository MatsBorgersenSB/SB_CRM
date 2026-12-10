import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { auditContactLifecycle } from "@/lib/contact-lifecycle-actions";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";

type RouteContext = { params: Promise<{ contactId: string }> };

export async function GET(request: Request, context: RouteContext) {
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
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("company") ?? undefined;

  try {
    const { contacts } = getServerSharePointServices();
    const existing = await contacts.getById(contactId).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(existing.ContactOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const audit = await auditContactLifecycle(contactId, companyId);
    return NextResponse.json(audit);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Lifecycle audit failed";
    return NextResponse.json({ error: message }, { status: 404 });
  }
}
