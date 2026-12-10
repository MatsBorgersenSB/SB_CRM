import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { executeContactArchive } from "@/lib/contact-lifecycle-actions";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { EmploymentStatus } from "@/types/contact-lifecycle";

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

  let body: { archived?: boolean; employmentStatus?: EmploymentStatus };
  try {
    body = (await request.json()) as { archived?: boolean; employmentStatus?: EmploymentStatus };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (body.archived === undefined) {
    return NextResponse.json({ error: "archived is required" }, { status: 400 });
  }

  try {
    const { contacts } = getServerSharePointServices();
    const existing = await contacts.getById(contactId).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(existing.ContactOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const contact = await executeContactArchive(
      contactId,
      body.archived,
      body.employmentStatus,
    );
    return NextResponse.json({ contact });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Archive failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
