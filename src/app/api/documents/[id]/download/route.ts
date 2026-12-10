import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import { canAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * GET /api/documents/[id]/download
 * Streams stored attachment content (base64) for download.
 * Requires session auth + ownership (or ADMIN/MANAGER via canAccessResource).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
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

  const { id } = await params;

  try {
    const prisma = getPrisma();
    const doc = await prisma.documentRecord.findUnique({
      where: { id },
      include: {
        opportunity: { select: { ownerId: true } },
        company: { select: { ownerId: true } },
      },
    });

    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const ownerId = doc.opportunity?.ownerId ?? doc.company?.ownerId ?? null;
    if (
      !canAccessResource(
        { id: actor.userId, role: actor.role },
        ownerId,
      )
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!doc.contentBase64) {
      // SharePoint is the source of truth once filed — the local blob is cleared.
      if (doc.sharepointWebUrl) {
        return NextResponse.redirect(doc.sharepointWebUrl, 302);
      }
      return NextResponse.json(
        {
          error: "No file content stored for this document",
          name: doc.name,
          mimeType: doc.mimeType,
          sizeBytes: doc.sizeBytes,
        },
        { status: 404 },
      );
    }

    const bytes = Buffer.from(doc.contentBase64, "base64");
    const mimeType = doc.mimeType || "application/octet-stream";
    const disposition = `attachment; filename="${doc.name.replace(/"/g, "")}"`;

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": disposition,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (error) {
    console.error("[documents download]", error);
    return NextResponse.json(
      {
        error: "Failed to download document",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
