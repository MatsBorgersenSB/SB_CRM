import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma";
import {
  assertM365IntegrationOwnership,
  EML_ATTACHMENT_ID,
  fetchM365MessageAttachmentsDetailed,
  fetchM365MessageMimeSource,
  resolveActorM365AccessToken,
  safeFileStem,
  type M365AttachmentMeta,
  type M365SkippedAttachment,
} from "@/lib/m365-client";
import {
  ingestEmailAttachmentToCompanySmartDocs,
  ingestEmailAttachmentToSmartDocs,
} from "@/lib/smartdocs-ingestion";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";
import { messageIdVariants, toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import { resolveOpportunityRelationId } from "@/lib/smartdocs-resolve-opportunity-relation-id";
import { readProjectById } from "@/lib/project-db";
import { classifyByFileName } from "@/lib/mock-ai-parser";
import JSZip from "jszip";

const ZIP_EXTENSIONS = new Set([".zip"]);
const EXTRACTABLE_EXTENSIONS = new Set([".pdf", ".docx", ".xlsx", ".pptx", ".png"]);
const MAX_ZIP_ENTRIES = 40;

function fileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function guessContentType(fileName: string): string {
  const ext = fileExtension(fileName);
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".docx")
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (ext === ".xlsx")
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === ".pptx")
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (ext === ".png") return "image/png";
  return "application/octet-stream";
}

async function extractSupportedZipAttachments(
  attachment: M365AttachmentMeta,
): Promise<M365AttachmentMeta[]> {
  if (!ZIP_EXTENSIONS.has(fileExtension(attachment.name)) || !attachment.contentBytes) return [];
  const zip = await JSZip.loadAsync(Buffer.from(attachment.contentBytes, "base64"));
  const extracted: M365AttachmentMeta[] = [];
  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (!EXTRACTABLE_EXTENSIONS.has(fileExtension(entry.name))) continue;
    const bytes = await entry.async("uint8array");
    extracted.push({
      id: `${attachment.id}::${entryPath}`,
      name: entry.name.split("/").pop() || entry.name,
      contentType: guessContentType(entry.name),
      size: bytes.byteLength,
      contentBytes: Buffer.from(bytes).toString("base64"),
    });
    if (extracted.length >= MAX_ZIP_ENTRIES) break;
  }
  return extracted;
}

/**
 * POST /api/m365/sync-attachments
 * Body: { emailMessageId: string, integrationId?: string }
 *
 * Pulls commercial attachments from Graph for the linked EmailMessageRecord
 * and upserts SmartDocs DocumentRecord rows.
 */
export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json(
        { error: error.message, code: "AUTH_REQUIRED" },
        { status: error.status },
      );
    }
    throw error;
  }

  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      emailMessageId?: string;
      emailExternalMessageIds?: string[];
      integrationId?: string;
      companyId?: string | null;
      opportunityId?: string | null;
      projectId?: string | null;
    };

    const emailMessageId = body.emailMessageId?.trim();
    const emailExternalMessageIds = Array.isArray(body.emailExternalMessageIds)
      ? body.emailExternalMessageIds.map((id) => id?.trim()).filter((id): id is string => Boolean(id))
      : [];
    const lookupExternalMessageIds = [
      ...new Set(emailExternalMessageIds.flatMap((id) => messageIdVariants(id))),
    ];

    if (!emailMessageId && emailExternalMessageIds.length === 0) {
      return NextResponse.json(
        { error: "emailMessageId or emailExternalMessageIds are required" },
        { status: 400 },
      );
    }

    const forcedCompanyId =
      typeof body.companyId === "string" && body.companyId.trim()
        ? body.companyId.trim()
        : undefined;
    const forcedOpportunityId =
      typeof body.opportunityId === "string" && body.opportunityId.trim()
        ? body.opportunityId.trim()
        : undefined;
    const forcedProjectId =
      typeof body.projectId === "string" && body.projectId.trim()
        ? body.projectId.trim()
        : undefined;

    const prisma = getPrisma();
    const emails =
      emailMessageId != null
        ? await prisma.emailMessageRecord.findMany({
            where: { id: emailMessageId },
            select: {
              id: true,
              externalMessageId: true,
              subject: true,
              originalMimeStored: true,
              opportunityId: true,
              contact: {
                select: {
                  companyId: true,
                  company: {
                    select: { id: true, name: true },
                  },
                },
              },
            },
          })
        : await prisma.emailMessageRecord.findMany({
            where: { externalMessageId: { in: lookupExternalMessageIds } },
            select: {
              id: true,
              externalMessageId: true,
              subject: true,
              originalMimeStored: true,
              opportunityId: true,
              contact: {
                select: {
                  companyId: true,
                  company: {
                    select: { id: true, name: true },
                  },
                },
              },
            },
          });

    if (!emails || emails.length === 0) {
      return NextResponse.json({ error: "No email messages found" }, { status: 404 });
    }

    const forcedOpportunity = forcedOpportunityId
      ? await prisma.opportunity.findUnique({
          where: { id: forcedOpportunityId },
          select: { id: true },
        })
      : null;
    if (forcedOpportunityId && !forcedOpportunity) {
      return NextResponse.json({ error: "Selected opportunity not found" }, { status: 400 });
    }

    const forcedProject = forcedProjectId ? await readProjectById(forcedProjectId) : null;
    if (forcedProjectId && !forcedProject) {
      return NextResponse.json({ error: "Selected project not found" }, { status: 400 });
    }

    const projectMappedOpportunityId = await resolveOpportunityRelationId(
      forcedProject?.linkedDealId ?? null,
    );

    const forcedCompany = forcedCompanyId
      ? await prisma.company.findUnique({
          where: { id: forcedCompanyId },
          select: { id: true, name: true },
        })
      : null;
    if (forcedCompanyId && !forcedCompany) {
      return NextResponse.json({ error: "Selected company not found" }, { status: 400 });
    }

    let integrationId = body.integrationId?.trim() || null;
    if (integrationId) {
      const ownership = await assertM365IntegrationOwnership(integrationId, actor.userId);
      if (!ownership.ok) {
        return NextResponse.json(
          { error: ownership.error },
          { status: ownership.status },
        );
      }
    } else {
      const active = await resolveActorM365AccessToken({
        userId: actor.userId,
        azureOid: actor.azureOid,
      });
      integrationId = active?.integrationId ?? null;
    }
    if (!integrationId) {
      return NextResponse.json(
        {
          error:
            "Microsoft 365 is not connected for this account. Connect once so SmartCRM can file attachments.",
          code: "M365_RECONNECT_REQUIRED",
          connectUrl: "/api/auth/m365/login?prompt=consent",
        },
        { status: 409 },
      );
    }

    let fetchedAttachments = 0;
    let documentsSaved = 0;
    let skippedEmailCount = 0;
    let zipArchivesDetected = 0;
    let zipFilesExtracted = 0;

    const ingestedDocuments: Array<{ id: string; name: string }> = [];
    const skippedAttachments: M365SkippedAttachment[] = [];
    for (const email of emails) {
      const messageId = toGraphRestMessageId(email.externalMessageId);
      if (!messageId) {
        skippedEmailCount += 1;
        continue;
      }

      if (messageId !== email.externalMessageId) {
        await prisma.emailMessageRecord
          .update({
            where: { id: email.id },
            data: { externalMessageId: messageId },
          })
          .catch(() => undefined);
      }

      const { files: emailAttachments, skipped } = await fetchM365MessageAttachmentsDetailed({
        integrationId,
        userId: actor.userId,
        messageId,
      });
      fetchedAttachments += emailAttachments.length;
      for (const row of skipped) skippedAttachments.push(row);

      // Per-mail control ledger: what was expected vs. what actually got filed.
      let originalFiled = 0;
      let failedCount = 0;
      let noDestination = false;

      const emailOpportunityId = await resolveOpportunityRelationId(
        email.opportunityId ?? null,
      );
      const relationOpportunityId =
        forcedOpportunityId ??
        projectMappedOpportunityId ??
        emailOpportunityId ??
        undefined;
      const hasForcedCompany = Boolean(forcedCompany?.id);
      const companyId =
        forcedCompany?.id ??
        email.contact?.companyId ??
        email.contact?.company?.id ??
        null;
      const companyName = forcedCompany?.name ?? email.contact?.company?.name ?? null;

      /** Files one attachment. Returns the doc, or null when there is no destination. */
      const fileOne = async (attachment: M365AttachmentMeta) => {
        // Opportunity folder when a deal exists; otherwise company documents (FS-006).
        if (relationOpportunityId && !hasForcedCompany) {
          return ingestEmailAttachmentToSmartDocs({
            opportunityId: relationOpportunityId,
            emailMessageId: email.id,
            attachment,
          });
        }
        if (!companyId || !companyName) return null;
        return ingestEmailAttachmentToCompanySmartDocs({
          companyId,
          companyName,
          opportunityId: relationOpportunityId ?? null,
          emailMessageId: email.id,
          attachment,
        });
      };

      // Preserve the original message (.eml) once — the legal/audit copy of the mail.
      let emlStored = email.originalMimeStored;
      if (!emlStored && (relationOpportunityId || (companyId && companyName))) {
        try {
          const originalMime = await fetchM365MessageMimeSource({
            integrationId,
            userId: actor.userId,
            messageId,
          });
          if (originalMime) {
            const emlDoc = await fileOne({
              id: EML_ATTACHMENT_ID,
              name: `${safeFileStem(email.subject)}.eml`,
              contentType: "message/rfc822",
              size: originalMime.length,
              contentBytes: originalMime.toString("base64"),
            });
            emlStored = Boolean(emlDoc);
          }
        } catch (emlError) {
          console.error("[m365 sync-attachments] .eml preservation failed", emlError);
        }
      }

      for (const attachment of emailAttachments) {
        let expandedAttachments: M365AttachmentMeta[] = [attachment];
        if (ZIP_EXTENSIONS.has(fileExtension(attachment.name))) {
          zipArchivesDetected += 1;
          const extracted = await extractSupportedZipAttachments(attachment);
          zipFilesExtracted += extracted.length;
          expandedAttachments = [attachment, ...extracted];
        }

        for (const expandedAttachment of expandedAttachments) {
          const isOriginal = expandedAttachment === attachment;
          try {
            const doc = await fileOne(expandedAttachment);
            if (!doc) {
              noDestination = true;
              if (isOriginal) skippedEmailCount += 1;
              continue;
            }
            documentsSaved += 1;
            // Metadata-only rows (bytes unavailable) do not count as filed.
            if (isOriginal && doc.hasContent) originalFiled += 1;
            ingestedDocuments.push({ id: doc.id, name: doc.name });
          } catch (fileError) {
            console.error("[m365 sync-attachments] filing failed", fileError);
            if (isOriginal) failedCount += 1;
          }
        }
      }

      const expected = emailAttachments.length;
      const status =
        expected === 0
          ? "none"
          : originalFiled >= expected
            ? "complete"
            : noDestination && originalFiled === 0
              ? "unfiled"
              : originalFiled > 0
                ? "partial"
                : "failed";
      await prisma.emailMessageRecord.update({
        where: { id: email.id },
        data: {
          attachmentSyncStatus: status,
          attachmentsExpected: expected,
          attachmentsFiled: originalFiled,
          attachmentsSkipped:
            skipped.length > 0 ? (skipped as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
          attachmentSyncedAt: new Date(),
          originalMimeStored: emlStored,
        },
      });
      if (failedCount > 0) {
        skippedAttachments.push({ name: `${failedCount} file(s)`, reason: "filing_failed" });
      }
    }

    return NextResponse.json({
      success: true,
      emailCount: emails.length,
      fetchedAttachments,
      documentsSaved,
      skippedEmailCount,
      skippedAttachments: skippedAttachments.slice(0, 40),
      zipArchivesDetected,
      zipFilesExtracted,
      documents: ingestedDocuments.slice(0, 80).map((doc) => {
        const classified = classifyByFileName(doc.name);
        return {
          id: doc.id,
          name: doc.name,
          docCategory: classified.DocCategory,
          docType: classified.DocType,
        };
      }),
      linkContext: {
        companyId: forcedCompany?.id ?? null,
        opportunityId:
          forcedOpportunityId ??
          projectMappedOpportunityId ??
          null,
        projectId: forcedProject?.id ?? null,
      },
    });
  } catch (error) {
    console.error("[m365 sync-attachments]", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to sync attachments",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
