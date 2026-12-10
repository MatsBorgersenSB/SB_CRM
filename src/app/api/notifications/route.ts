import { NextResponse } from "next/server";
import {
  countUnreadForUser,
  createNotification,
  listNotificationsForUser,
} from "@/lib/notifications/notification-service";
import { isAdmin } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
  sessionActorToAuditInput,
} from "@/lib/security/session-actor";

/**
 * GET /api/notifications — active notifications for the current session user.
 * Seeds a welcome INFO notification once when the inbox is empty.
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

  const userId = actor.userId;
  const view = new URL(request.url).searchParams.get("view");

  try {
    if (view === "count") {
      const unreadCount = await countUnreadForUser(userId);
      return NextResponse.json({ success: true, unreadCount });
    }

    let notifications = await listNotificationsForUser(userId, { limit: 40 });

    if (notifications.length === 0) {
      await createNotification({
        userId,
        title: "Welcome to SmartCRM alerts",
        message:
          "Deal wins, approvals, and team alerts will appear here. You decide what to act on.",
        type: "INFO",
        link: "/attention",
        actor: sessionActorToAuditInput(actor),
      });
      notifications = await listNotificationsForUser(userId, { limit: 40 });
    }

    const unreadCount = notifications.filter((row) => !row.read).length;

    return NextResponse.json({
      success: true,
      notifications,
      unreadCount,
    });
  } catch (error) {
    console.error("[notifications GET]", error);
    return NextResponse.json(
      { error: "Failed to load notifications" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/notifications — create a notification for a user.
 */
export async function POST(request: Request) {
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

  try {
    const body = (await request.json()) as {
      userId?: string;
      title?: string;
      message?: string;
      type?: "INFO" | "ALERT" | "APPROVAL" | "DEAL_WIN";
      link?: string;
    };

    const auditActor = sessionActorToAuditInput(actor);
    const title = body.title?.trim();
    const message = body.message?.trim();
    const type = body.type ?? "INFO";

    if (!title || !message) {
      return NextResponse.json(
        { error: "title and message are required" },
        { status: 400 },
      );
    }

    const requestedUserId = body.userId?.trim();
    if (
      requestedUserId &&
      requestedUserId !== actor.userId &&
      !isAdmin({ role: actor.role })
    ) {
      return NextResponse.json(
        { error: "Only admins can create notifications for another user" },
        { status: 403 },
      );
    }

    const notification = await createNotification({
      userId: requestedUserId || actor.userId,
      title,
      message,
      type,
      link: body.link,
      actor: auditActor,
    });

    return NextResponse.json({ success: true, notification }, { status: 201 });
  } catch (error) {
    console.error("[notifications POST]", error);
    return NextResponse.json(
      { error: "Failed to create notification" },
      { status: 500 },
    );
  }
}
