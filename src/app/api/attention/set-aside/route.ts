import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import {
  listCoPilotDismissalKeys,
  normalizeCoPilotUserEmail,
  recordCoPilotDismissal,
} from "@/lib/smartassist-copilot-dismissals";

const PREFIX = "attention:";
const NOTE = "Set aside from Today.";

function attentionKey(id: string): string {
  return `${PREFIX}${id.trim()}`;
}

function attentionId(key: string): string | null {
  return key.startsWith(PREFIX) ? key.slice(PREFIX.length) : null;
}

export async function GET(request: Request) {
  const userEmail = new URL(request.url).searchParams.get("userEmail");
  try {
    const keys = await listCoPilotDismissalKeys(userEmail);
    const ids = keys.map(attentionId).filter((id): id is string => Boolean(id));
    return NextResponse.json({ ids });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load set-aside.";
    return NextResponse.json({ error: message, ids: [] as string[] }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let body: { id?: string; userEmail?: string; userDisplayName?: string };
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
    await recordCoPilotDismissal({
      suggestionKey: attentionKey(id),
      note: NOTE,
      actionKind: "set_aside",
      userEmail: body.userEmail,
      userDisplayName: body.userDisplayName,
    });
    return NextResponse.json({ id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save set-aside.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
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
        userEmail: normalizeCoPilotUserEmail(body.userEmail),
      },
    });
    return NextResponse.json({ id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not restore set-aside.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
