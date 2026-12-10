import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import { canCreateCompany } from "@/lib/permissions";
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
import type { NewCompanyInput } from "@/lib/entity-id";
import {
  parsePageRequest,
  sharePointErrorResponse,
} from "@/services/sharepoint/server/api-utils";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import { companyRouteKey } from "@/types/company-360";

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
    const { companies } = getServerSharePointServices();
    const page = parsePageRequest(request);
    const result = await companies.list(page);

    const scopedItems =
      actor.enterpriseRole === "ADMIN" || actor.enterpriseRole === "MANAGER"
        ? result.items
        : result.items.filter((company) =>
            actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner)),
          );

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

  if (!canCreateCompany(actor.role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden("Insufficient role to create companies"),
    );
  }

  const body = (await request.json()) as NewCompanyInput;
  const accountOwner = await resolveActorAccountOwner(actor, body.AccountOwner);

  try {
    const { companies } = getServerSharePointServices();
    const company = await companies.create({ ...body, AccountOwner: accountOwner });

    const key = companyRouteKey(company);
    await logAuditEvent({
      ...sessionActorToAuditInput(actor),
      action: "COMPANY_CREATED",
      entityType: "Company",
      entityId: key || company.CompanyID,
      ipAddress: clientIpFromRequest(request),
      metadata: {
        title: company.Title,
        code: company.code ?? company.CompanyID,
        owner: accountOwner.Title,
        ownerId: accountOwner.Id,
      },
    });

    revalidatePath("/companies");
    revalidatePath("/contacts");

    return NextResponse.json(
      {
        ...company,
        href: `/companies/${encodeURIComponent(key)}`,
      },
      { status: 201 },
    );
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
