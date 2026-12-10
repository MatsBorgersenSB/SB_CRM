import { NextResponse } from "next/server";
import { canUploadSmartDocs } from "@/lib/permissions";
import { buildProjectDocumentFindings } from "@/lib/opportunity-document-findings";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  if (!canUploadSmartDocs(actor.role) && actor.role !== "admin") {
    return NextResponse.json(
      { error: "You cannot turn documents into findings with this role" },
      { status: 403 },
    );
  }

  try {
    const result = await buildProjectDocumentFindings(projectId);
    return NextResponse.json(result);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    console.warn(
      "[project-findings] document/correspondence read failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Could not read sources on this project" },
      { status: 500 },
    );
  }
}
