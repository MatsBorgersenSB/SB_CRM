import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import {
  buildCompanySmartDocIdentityPreview,
} from "@/lib/smartdoc-identity";
import { canUploadSmartDocs } from "@/lib/permissions";
import {
  resolveCompanyForSmartDocs,
} from "@/lib/pipeline-db";
import {
  readLiveSmartDocsForCompany,
  readLiveSmartDocsLibrary,
} from "@/lib/prisma-data";
import { buildCompanyDocumentContext } from "@/lib/smartdoc-library-engine";
import {
  filedSharePointFromJson,
  importCompanySmartDoc,
  type FiledSharePointSmartDoc,
} from "@/lib/smartdoc-import";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import type { CreateSmartDocInput, SmartDocCategory } from "@/types/smartdoc-library";
import {
  SMARTDOC_CATEGORIES,
  normalizeSmartDocOrigin,
} from "@/types/smartdoc-library";

async function parseCreateSmartDocRequest(request: Request): Promise<{
  metadata: CreateSmartDocInput;
  file?: { bytes: Buffer; mimeType: string | null; originalFileName: string };
  sharePoint?: FiledSharePointSmartDoc;
}> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const DocCategory = String(form.get("DocCategory") ?? "");
    const DocType = String(form.get("DocType") ?? "").trim();
    const DocumentName = String(form.get("DocumentName") ?? "").trim();
    const originalFileName =
      String(form.get("originalFileName") ?? "").trim() || undefined;
    const Origin = normalizeSmartDocOrigin(String(form.get("Origin") ?? ""));
    const Counterparty = String(form.get("Counterparty") ?? "").trim() || undefined;
    const LinkedDealId =
      String(form.get("LinkedDealId") ?? "").trim() || undefined;
    const LinkedProjectId =
      String(form.get("LinkedProjectId") ?? "").trim() || undefined;
    const upload = form.get("file");

    let file:
      | { bytes: Buffer; mimeType: string | null; originalFileName: string }
      | undefined;

    if (upload instanceof File && upload.size > 0) {
      const bytes = Buffer.from(await upload.arrayBuffer());
      file = {
        bytes,
        mimeType: upload.type || null,
        originalFileName: upload.name || originalFileName || DocumentName,
      };
    }

    return {
      metadata: {
        DocCategory: DocCategory as SmartDocCategory,
        DocType,
        DocumentName,
        originalFileName: originalFileName ?? file?.originalFileName,
        Origin,
        Counterparty,
        LinkedDealId,
        LinkedProjectId,
      },
      file,
    };
  }

  const body = (await request.json()) as CreateSmartDocInput & {
    fileBase64?: string;
    mimeType?: string;
  };

  const sharePoint = filedSharePointFromJson(body as unknown as Record<string, unknown>);

  let file:
    | { bytes: Buffer; mimeType: string | null; originalFileName: string }
    | undefined;

  if (!sharePoint && body.fileBase64?.trim()) {
    file = {
      bytes: Buffer.from(body.fileBase64, "base64"),
      mimeType: body.mimeType ?? null,
      originalFileName:
        body.originalFileName?.trim() ||
        `${body.DocumentName?.trim() || "document"}.pdf`,
    };
  }

  return {
    metadata: {
      DocCategory: body.DocCategory,
      DocType: body.DocType,
      DocumentName: body.DocumentName,
      originalFileName: body.originalFileName,
      Origin: normalizeSmartDocOrigin(body.Origin),
      Counterparty: body.Counterparty?.trim() || undefined,
      LinkedDealId: body.LinkedDealId?.trim() || undefined,
      LinkedProjectId: body.LinkedProjectId?.trim() || undefined,
    },
    file,
    sharePoint,
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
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

  const { companyId } = await params;
  const { searchParams } = new URL(request.url);
  const previewCategory = searchParams.get("category");
  const previewType = searchParams.get("type");

  try {
    const [company, documents, library] = await Promise.all([
      resolveCompanyForSmartDocs(companyId),
      readLiveSmartDocsForCompany(companyId),
      readLiveSmartDocsLibrary(),
    ]);

    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
      return NextResponse.json(
        {
          error:
            "You do not have access to this company's documents. You must own the company, or sign in with a manager/admin account.",
        },
        { status: 403 },
      );
    }

    const context = buildCompanyDocumentContext(company);

    let identityPreview = null;
    if (
      previewCategory &&
      previewType &&
      SMARTDOC_CATEGORIES.includes(previewCategory as SmartDocCategory)
    ) {
      identityPreview = buildCompanySmartDocIdentityPreview(
        context.companyCode,
        context.companyName,
        previewCategory as SmartDocCategory,
        previewType,
        library.map((record) => record.SmartDocID),
      );
    }

    return NextResponse.json({
      context,
      documents,
      identityPreview,
      existingIdentityIds: library.map((record) => record.SmartDocID),
    });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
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

  const { companyId } = await params;

  if (!canUploadSmartDocs(actor.role)) {
    return sharePointErrorResponse(
      SharePointServiceError.forbidden(
        "You cannot upload SmartDocs for this company",
      ),
    );
  }

  try {
    const accessCompany = await resolveCompanyForSmartDocs(companyId);
    if (!accessCompany) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(accessCompany.AccountOwner))) {
      return NextResponse.json(
        {
          error:
            "You do not have access to create documents for this company. You must own the company, or sign in with a manager/admin account.",
        },
        { status: 403 },
      );
    }

    const { metadata, file, sharePoint } = await parseCreateSmartDocRequest(request);

    if (
      !metadata.DocCategory ||
      !SMARTDOC_CATEGORIES.includes(metadata.DocCategory as SmartDocCategory) ||
      !metadata.DocType?.trim() ||
      !metadata.DocumentName?.trim()
    ) {
      return NextResponse.json(
        { error: "DocCategory, DocType, and DocumentName are required" },
        { status: 400 },
      );
    }

    // Explicit reject: do not accept DocumentSetID on company path (PI/BQ stuffing).
    if ((metadata as CreateSmartDocInput & { DocumentSetID?: string }).DocumentSetID) {
      return NextResponse.json(
        {
          error:
            "Company-owned SmartDocs cannot join opportunity Document Sets (PI/BQ/FQ)",
        },
        { status: 400 },
      );
    }

    const imported = await importCompanySmartDoc({
      companyId,
      metadata: {
        DocCategory: metadata.DocCategory,
        DocType: metadata.DocType.trim(),
        DocumentName: metadata.DocumentName.trim(),
        originalFileName: metadata.originalFileName,
        Origin: metadata.Origin,
        Counterparty: metadata.Counterparty,
        LinkedDealId: metadata.LinkedDealId,
        LinkedProjectId: metadata.LinkedProjectId,
      },
      file,
      sharePoint,
    });

    const [company, documents] = await Promise.all([
      resolveCompanyForSmartDocs(companyId),
      readLiveSmartDocsForCompany(companyId),
    ]);

    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const context = buildCompanyDocumentContext(company);

    return NextResponse.json({
      context,
      document: imported.libraryRecord,
      documents,
      documentRecordId: imported.documentRecordId,
      sharepointWebUrl: imported.sharepointWebUrl,
      existingIdentityIds: (await readLiveSmartDocsLibrary()).map((row) => row.SmartDocID),
    });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
