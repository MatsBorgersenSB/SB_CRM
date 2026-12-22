import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import {
  listCoPilotDismissalKeys,
  normalizeCoPilotUserEmail,
  recordCoPilotDismissal,
} from "@/lib/smartassist-copilot-dismissals";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { COPILOT_DISMISS_NOTE_MIN } from "@/lib/smartassist-copilot-dismiss-constants";

const PREFIX = "attention:";

function attentionKey(id: string): string {
  return `${PREFIX}${id.trim()}`;
}

function attentionId(key: string): string | null {
  return key.startsWith(PREFIX) ? key.slice(PREFIX.length) : null;
}

function authErrorResponse(error: unknown) {
  if (error instanceof SessionActorError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return null;
}

export async function GET() {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return authError;
    throw error;
  }

  try {
    const keys = await listCoPilotDismissalKeys(actor.email);
    const ids = keys.map(attentionId).filter((id): id is string => Boolean(id));
    return NextResponse.json({ ids });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load set-aside.";
    return NextResponse.json({ error: message, ids: [] as string[] }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return authError;
    throw error;
  }

  let body: { id?: string; note?: string; userEmail?: string; userDisplayName?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const id = body.id?.trim();
  if (!id) {
    return NextResponse.json({ error: "An attention id is required." }, { status: 400 });
  }
  const note = body.note?.trim() ?? "";
  if (note.length < COPILOT_DISMISS_NOTE_MIN) {
    return NextResponse.json(
      {
        error: `A short reason is required (at least ${COPILOT_DISMISS_NOTE_MIN} characters).`,
      },
      { status: 400 },
    );
  }
  try {
    // Ignore client-supplied userEmail / userDisplayName — scope to session actor.
    await recordCoPilotDismissal({
      suggestionKey: attentionKey(id),
      note,
      actionKind: "set_aside",
      userEmail: actor.email,
      userDisplayName: actor.name,
    });
    return NextResponse.json({ id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the cancel.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    const authError = authErrorResponse(error);
    if (authError) return authError;
    throw error;
  }

  let body: { id?: string; userEmail?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const id = body.id?.trim();
  if (!id) {
    return NextResponse.json({ error: "An attention id is required." }, { status: 400 });
  }
  try {
    const prisma = getPrisma();
    await prisma.coPilotDismissal.deleteMany({
      where: {
        suggestionKey: attentionKey(id),
        userEmail: normalizeCoPilotUserEmail(actor.email),
      },
    });
    return NextResponse.json({ id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not restore set-aside.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
