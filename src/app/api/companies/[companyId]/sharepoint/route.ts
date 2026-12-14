import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { provisionCompanyDocumentsSharePointFolder } from "@/lib/m365/provision-company-folder";
import { canUploadSmartDocs } from "@/lib/permissions";
import { resolveCompanyForSmartDocs } from "@/lib/pipeline-db";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
  type SessionActor,
} from "@/lib/security/session-actor";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";

async function resolveCompanyDocumentsFolder(companyId: string) {
  const company = await resolveCompanyForSmartDocs(companyId);
  if (!company) return null;
  const folder = await provisionCompanyDocumentsSharePointFolder(company.Title);
  return { company, folder };
}

function folderResponse(
  company: { CompanyID: string; Title: string },
  folder: { folderId: string; webUrl: string; path: string },
  extra: Record<string, unknown> = {},
) {
  return NextResponse.json({
    ...extra,
    companyId: company.CompanyID,
    companyName: company.Title,
    sharepointFolderId: folder.folderId,
    sharepointFolderUrl: folder.webUrl,
    sharepointFolderPath: folder.path,
  });
}

async function requireActorForCompany(companyId: string): Promise<
  | { actor: SessionActor; company: NonNullable<Awaited<ReturnType<typeof resolveCompanyForSmartDocs>>> }
  | { error: NextResponse }
> {
  const actor = await requireSessionActor();
  const company = await resolveCompanyForSmartDocs(companyId);
  if (!company) {
    return { error: NextResponse.json({ error: "Company not found" }, { status: 404 }) };
  }
  if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
    return {
      error: NextResponse.json(
        {
          error:
            "You do not have access to this company's SharePoint folder. You must own the company, or sign in with a manager/admin account.",
        },
        { status: 403 },
      ),
    };
  }
  return { actor, company };
}

/**
 * Resolve (and create if missing) the company Documents folder in SharePoint.
 * Path SoT: /Companies/{CompanyName}/Documents
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  try {
    const gate = await requireActorForCompany(companyId);
    if ("error" in gate) return gate.error;

    const resolved = await resolveCompanyDocumentsFolder(companyId);
    if (!resolved) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    return folderResponse(resolved.company, resolved.folder);
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return sharePointErrorResponse(error);
  }
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  try {
    const gate = await requireActorForCompany(companyId);
    if ("error" in gate) return gate.error;

    if (!canUploadSmartDocs(gate.actor.role)) {
      return sharePointErrorResponse(
        SharePointServiceError.forbidden(
          "You cannot create the SharePoint folder for this company",
        ),
      );
    }

    const resolved = await resolveCompanyDocumentsFolder(companyId);
    if (!resolved) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    return folderResponse(resolved.company, resolved.folder, { created: true });
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/companies/sharepoint] provision failed", error);
    return sharePointErrorResponse(error);
  }
}
