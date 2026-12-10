import { NextResponse } from "next/server";
import {
  listActivitiesForCompany,
  listActivitiesForContact,
  listActivitiesForOpportunity,
  listActivitiesForProject,
} from "@/lib/activity-store";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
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
import type { CreateActivityInput } from "@/types/activity";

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
    const url = new URL(request.url);
    const companyId = url.searchParams.get("companyId")?.trim();
    const contactId = url.searchParams.get("contactId")?.trim();
    const opportunityId = url.searchParams.get("opportunityId")?.trim();
    const projectId = url.searchParams.get("projectId")?.trim();

    const scopeToOwner = <T extends { ActivityOwner?: Parameters<typeof ownerIdFromPerson>[0] }>(
      items: T[],
    ) =>
      actor.enterpriseRole === "ADMIN" || actor.enterpriseRole === "MANAGER"
        ? items
        : items.filter((item) =>
            actorCanAccessResource(actor, ownerIdFromPerson(item.ActivityOwner)),
          );

    if (contactId) {
      return NextResponse.json(scopeToOwner(await listActivitiesForContact(contactId)));
    }
    if (companyId) {
      return NextResponse.json(scopeToOwner(await listActivitiesForCompany(companyId)));
    }
    if (opportunityId) {
      return NextResponse.json(
        scopeToOwner(await listActivitiesForOpportunity(opportunityId)),
      );
    }
    if (projectId) {
      return NextResponse.json(scopeToOwner(await listActivitiesForProject(projectId)));
    }

    const { activities } = getServerSharePointServices();
    const page = parsePageRequest(request);
    const result = await activities.list(page);
    const scopedItems = scopeToOwner(result.items);

    if (page.pageSize || page.skipToken) {
      return NextResponse.json({ ...result, items: scopedItems });
    }

    return NextResponse.json(scopedItems);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const body = (await request.json()) as CreateActivityInput;
  const activityOwner = await resolveActorAccountOwner(actor, body.ActivityOwner);

  try {
    const { activities } = getServerSharePointServices();
    const activity = await activities.create({
      ...body,
      ActivityOwner: activityOwner,
    });
    return NextResponse.json(activity, { status: 201 });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
