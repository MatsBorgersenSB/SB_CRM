import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import { m365OAuthScopes, verifyStoredM365TokenReadable } from "@/lib/m365-client";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";
import { getSharePointEnvironment } from "@/services/sharepoint/config/environment";

/**
 * GET /api/m365/status — connection health for Graph + SharePoint backend.
 * Strictly scoped to the authenticated user's `userId` (no unscoped fallback).
 */
export async function GET() {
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

  const active = await prisma.externalIntegration.findFirst({
    where: {
      provider: "m365_graph",
      status: "active",
      userId: actor.userId,
    },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      status: true,
      userId: true,
      userObjectId: true,
      accessToken: true,
      refreshToken: true,
      tokenExpiresAt: true,
      lastSyncedAt: true,
      updatedAt: true,
    },
  });

  const tokenCheck = active ? verifyStoredM365TokenReadable(active) : null;
  const connected = Boolean(active && tokenCheck?.ok);
  const needsReconnect = Boolean(active && tokenCheck && !tokenCheck.ok);
  const sp = getSharePointEnvironment();

  return NextResponse.json({
    connected,
    needsReconnect,
    reason: tokenCheck && !tokenCheck.ok ? tokenCheck.reason : null,
    integrationId: active?.id ?? null,
    tokenExpiresAt: active?.tokenExpiresAt?.toISOString() ?? null,
    lastSyncedAt: active?.lastSyncedAt?.toISOString() ?? null,
    scopes: m365OAuthScopes(),
    sharePoint: {
      transport: sp.transport,
      siteConfigured: Boolean(sp.siteId.trim()),
      ready: sp.transport === "graph" && Boolean(sp.siteId.trim()),
    },
    connectUrl: "/api/auth/m365/login",
    outlookAddIn: {
      relationshipCard: "/outlook-addin",
      meetingBriefing: "/outlook/meeting-briefing",
      manifestHint: "Sideload outlook/relationship-card/manifest.xml in Outlook",
    },
  });
}
