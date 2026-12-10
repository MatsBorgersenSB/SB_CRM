import { NextResponse } from "next/server";
import { assignDocumentToSet } from "@/lib/document-set-actions";
import { canUploadSmartDocs } from "@/lib/permissions";
import { requireDealAccess } from "@/lib/security/deal-access";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; setId: string }> },
) {
  const { id, setId } = await params;
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const role = actor.role;

  if (!canUploadSmartDocs(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const access = await requireDealAccess(actor, id);
  if (access.error) return access.error;

  try {
    const body = (await request.json()) as { smartDocId?: string };
    if (!body.smartDocId?.trim()) {
      return NextResponse.json({ error: "smartDocId is required" }, { status: 400 });
    }

    const record = await assignDocumentToSet(body.smartDocId.trim(), setId);
    return NextResponse.json({ document: record });
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
