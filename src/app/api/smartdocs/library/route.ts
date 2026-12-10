import { NextResponse } from "next/server";
import { readLiveSmartDocsLibrary } from "@/lib/prisma-data";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

export const dynamic = "force-dynamic";

export async function GET() {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const library = await readLiveSmartDocsLibrary();
  return NextResponse.json({ library });
}
