import { NextResponse } from "next/server";
import { buildM365MeetingBriefing } from "@/lib/m365";
import { m365Error, m365Json } from "@/lib/m365/api-response";
import { loadM365PaneContext } from "@/lib/m365/pane-context";
import { readMarketFacts } from "@/lib/market-facts-data";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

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

  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  const emails = [
    ...searchParams.getAll("email"),
    ...(searchParams.get("emails")?.split(",") ?? []),
  ]
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.includes("@"));
  const email = emails[0];

  if (!companyId && emails.length === 0) {
    return m365Error("Provide companyId or email query parameter", 400);
  }

  try {
    const [{ ctx, resolved }, marketFacts] = await Promise.all([
      loadM365PaneContext({ email, emails, companyId }),
      readMarketFacts().catch(() => []),
    ]);

    if (!resolved) {
      return m365Error("No matching account found for this context", 404);
    }

    return m365Json(
      buildM365MeetingBriefing(resolved.company, ctx, {
        contact: resolved.contact,
        counterpartyEmail: resolved.contact?.Email || email,
        marketFacts,
      }),
    );
  } catch {
    return m365Error("Failed to build meeting briefing intelligence", 500);
  }
}
