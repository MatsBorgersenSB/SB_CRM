import { NextResponse } from "next/server";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import type { SharePointPerson } from "@/types/company";
import { importQuickImport, type QuickImportPreview } from "@/lib/discovery/quick-import";

export async function POST(request: Request) {
  let body: { preview?: QuickImportPreview; accountOwner?: SharePointPerson | null };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (!body.preview) {
    return NextResponse.json({ error: "Preview payload is required" }, { status: 400 });
  }

  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const accountOwner = await resolveActorAccountOwner(actor, body.accountOwner);

  try {
    const result = await importQuickImport(body.preview, {
      accountOwner,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
