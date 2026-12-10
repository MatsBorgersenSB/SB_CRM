import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import {
  parsePageRequest,
  sharePointErrorResponse,
} from "@/services/sharepoint/server/api-utils";
import { getServerSharePointServices } from "@/services/sharepoint/factory";

export async function GET(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  try {
    const { contacts } = getServerSharePointServices();
    const page = parsePageRequest(request);
    const result = await contacts.list(page);

    const scopedItems =
      actor.enterpriseRole === "ADMIN" || actor.enterpriseRole === "MANAGER"
        ? result.items
        : result.items.filter((contact) =>
            actorCanAccessResource(actor, ownerIdFromPerson(contact.ContactOwner)),
          );

    if (page.pageSize || page.skipToken) {
      return NextResponse.json({ ...result, items: scopedItems });
    }

    return NextResponse.json(scopedItems);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
