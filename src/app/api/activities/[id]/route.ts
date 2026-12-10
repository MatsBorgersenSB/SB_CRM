import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
  type SessionActor,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { UpdateActivityInput } from "@/types/activity";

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
  { params }: { params: Promise<{ id: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { id } = await params;

  try {
    const { activities } = getServerSharePointServices();
    const activity = await activities.getById(id);
    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(activity.ActivityOwner));
    if (denied) return denied;
    return NextResponse.json(activity);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { id } = await params;

  try {
    const { activities } = getServerSharePointServices();
    const existing = await activities.getById(id).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Activity not found" }, { status: 404 });
    }
    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(existing.ActivityOwner));
    if (denied) return denied;

    await activities.delete(id);
    return NextResponse.json({ deleted: true, id });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actorOrError = await requireActor();
  if (actorOrError instanceof NextResponse) return actorOrError;
  const actor = actorOrError;

  const { id } = await params;
  const body = (await request.json()) as UpdateActivityInput;

  try {
    const { activities } = getServerSharePointServices();
    const existing = await activities.getById(id).catch(() => null);
    if (!existing) {
      return NextResponse.json({ error: "Activity not found" }, { status: 404 });
    }
    const denied = forbiddenIfNoAccess(actor, ownerIdFromPerson(existing.ActivityOwner));
    if (denied) return denied;

    if (body.ActivityOwner !== undefined) {
      body.ActivityOwner = await resolveActorAccountOwner(actor, body.ActivityOwner);
    }

    const updated = await activities.update(id, body);
    return NextResponse.json(updated);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
