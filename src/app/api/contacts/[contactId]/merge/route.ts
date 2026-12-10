import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { executeContactMerge } from "@/lib/contact-lifecycle-actions";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";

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

  if (actor.enterpriseRole !== "ADMIN" && actor.enterpriseRole !== "MANAGER") {
    return NextResponse.json(
      { error: "Forbidden — merge requires ADMIN or MANAGER" },
      { status: 403 },
    );
  }

  const { contactId } = await context.params;

  let body: { secondaryContactId?: string };
  try {
    body = (await request.json()) as { secondaryContactId?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.secondaryContactId) {
    return NextResponse.json({ error: "secondaryContactId is required" }, { status: 400 });
  }

  if (body.secondaryContactId === contactId) {
    return NextResponse.json({ error: "Cannot merge a contact with itself" }, { status: 400 });
  }

  try {
    const { contacts } = getServerSharePointServices();
    const [primary, secondary] = await Promise.all([
      contacts.getById(contactId).catch(() => null),
      contacts.getById(body.secondaryContactId).catch(() => null),
    ]);
    if (!primary || !secondary) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }

    if (
      !actorCanAccessResource(actor, ownerIdFromPerson(primary.ContactOwner)) ||
      !actorCanAccessResource(actor, ownerIdFromPerson(secondary.ContactOwner))
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const contact = await executeContactMerge(contactId, body.secondaryContactId);
    return NextResponse.json({ contact });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Merge failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
