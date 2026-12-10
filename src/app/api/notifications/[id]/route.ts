import { NextResponse } from "next/server";
import { markAsRead } from "@/lib/notifications/notification-service";
import { withPrismaRetry } from "@/lib/prisma";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

/**
 * PATCH /api/notifications/[id] — mark a notification as read (own inbox only).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { id } = await params;

  try {
    const body = (await request.json().catch(() => ({}))) as { read?: boolean };
    if (body.read === false) {
      return NextResponse.json(
        { error: "Only marking as read is supported" },
        { status: 400 },
      );
    }

    const existing = await withPrismaRetry((prisma) =>
      prisma.notification.findUnique({ where: { id } }),
    );
    if (!existing) {
      return NextResponse.json({ error: "Notification not found" }, { status: 404 });
    }

    if (existing.userId !== actor.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updated = await markAsRead(id);
    if (!updated) {
      return NextResponse.json({ error: "Notification not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, notification: updated });
  } catch (error) {
    console.error("[notifications PATCH]", error);
    return NextResponse.json(
      { error: "Failed to update notification" },
      { status: 500 },
    );
  }
}
