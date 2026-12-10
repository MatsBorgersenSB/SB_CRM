import { NextResponse } from "next/server";
import {
  clearConversationHandled,
  markConversationHandled,
} from "@/lib/email-intelligence-data";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

type Params = { params: Promise<{ conversationId: string }> };

function failure(label: string, error: unknown) {
  console.error(label, error);
  return NextResponse.json(
    {
      error: "Could not update this conversation. If this keeps happening, run npm run db:migrate.",
      detail: error instanceof Error ? error.message : "Unknown error",
    },
    { status: 500 },
  );
}

async function requireNonClientActor() {
  const actor = await requireSessionActor();
  if (actor.role === "client_lead") {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { actor };
}

/** Mark a conversation "no reply needed". A newer message brings the ask back. */
export async function POST(_request: Request, { params }: Params) {
  try {
    const gate = await requireNonClientActor();
    if ("error" in gate) return gate.error;
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { conversationId } = await params;
  try {
    const handledAt = await markConversationHandled(conversationId);
    return NextResponse.json({ ok: true, conversationId, handledAt });
  } catch (error) {
    return failure("[conversation handled POST]", error);
  }
}

/** Undo "no reply needed". */
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const gate = await requireNonClientActor();
    if ("error" in gate) return gate.error;
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { conversationId } = await params;
  try {
    await clearConversationHandled(conversationId);
    return NextResponse.json({ ok: true, conversationId });
  } catch (error) {
    return failure("[conversation handled DELETE]", error);
  }
}
