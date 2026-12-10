import { NextResponse } from "next/server";
import { searchLiveContacts } from "@/lib/contact-search";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * GET /api/contacts/search?q=  — Contact Registry hits for Outlook assign / pickers.
 */
export async function GET(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const query = new URL(request.url).searchParams.get("q")?.trim() || "";
  if (query.length < 2) {
    return NextResponse.json({ contacts: [] });
  }

  try {
    const contacts = await searchLiveContacts(query);
    return NextResponse.json({ contacts });
  } catch (error) {
    console.error("[contacts search]", error);
    return NextResponse.json(
      {
        error: "Could not search contacts",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
