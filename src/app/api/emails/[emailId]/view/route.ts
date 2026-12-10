import { NextResponse } from "next/server";
import { readEmailMessageView } from "@/lib/email-message-view";
import { getPrisma } from "@/lib/prisma";
import { actorCanAccessResource } from "@/lib/security/rbac";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";

/**
 * Preview text + Outlook webLink for a synced EmailMessageRecord.
 * GET /api/emails/[emailId]/view?enrich=1
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;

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

  const enrichParam = new URL(request.url).searchParams.get("enrich");
  const enrich = enrichParam !== "0" && enrichParam !== "false";

  try {
    const prisma = getPrisma();
    const message = await prisma.emailMessageRecord.findUnique({
      where: { id: emailId },
      select: {
        userId: true,
        opportunity: { select: { ownerId: true } },
        contact: { select: { ownerId: true } },
      },
    });
    if (!message) {
      return NextResponse.json({ error: "Email not found" }, { status: 404 });
    }

    const ownerCandidates = [
      message.userId,
      message.opportunity?.ownerId,
      message.contact?.ownerId,
    ];
    const allowed = ownerCandidates.some((ownerId) =>
      actorCanAccessResource(actor, ownerId),
    );
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const view = await readEmailMessageView(emailId, { enrich, userId: actor.userId });
    if (!view) {
      return NextResponse.json({ error: "Email not found" }, { status: 404 });
    }
    return NextResponse.json(view);
  } catch (error) {
    console.error("[emails view GET]", error);
    return NextResponse.json(
      {
        error: "Failed to load email view",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
