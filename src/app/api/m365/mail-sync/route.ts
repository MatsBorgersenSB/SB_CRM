import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import { syncMailDeltaForIntegration } from "@/lib/m365/mail-delta-ingest";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";

/**
 * Manual mailbox sync for the signed-in user's M365 Connect integration.
 * POST /api/m365/mail-sync
 * Strictly scoped to `actor.userId` (no unscoped fallback).
 */
export async function POST() {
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

  const prisma = getPrisma();

  const target = await prisma.externalIntegration.findFirst({
    where: {
      provider: "m365_graph",
      status: "active",
      userId: actor.userId,
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });

  if (!target) {
    return NextResponse.json(
      {
        error:
          "No active Microsoft 365 connection. Connect on /m365-preview first.",
      },
      { status: 404 },
    );
  }

  try {
    const result = await syncMailDeltaForIntegration(target.id);
    if (result.status === "skipped") {
      return NextResponse.json(
        {
          error:
            "Your Microsoft 365 session could not be read or has expired. Reconnect Microsoft 365 to sync mail.",
          code: "M365_RECONNECT_REQUIRED",
          connectUrl: "/api/auth/m365/login",
          result,
        },
        { status: 401 },
      );
    }
    if (result.status === "error") {
      return NextResponse.json(
        { error: result.error ?? "Mail sync failed", result },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    console.error("[m365/mail-sync]", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Mail sync failed" },
      { status: 500 },
    );
  }
}
