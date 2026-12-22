import "server-only";

import { isFollowUpOpen } from "@/lib/activity-utils";
import {
  storedMailByActivityId,
  type StoredMailRecord,
} from "@/lib/commitment-mail-evidence";
import { getPrisma } from "@/lib/prisma";
import type { Activity } from "@/types/activity";
import type { AttentionStoredMail } from "@/types/attention-item";

async function mailboxEmailForUserId(
  userId: string | null | undefined,
): Promise<string | null> {
  const id = userId?.trim();
  if (!id) return null;
  const prisma = getPrisma();
  const numeric = Number(id);
  const user = await prisma.user.findFirst({
    where: Number.isInteger(numeric)
      ? { OR: [{ id }, { legacyNumericId: numeric }] }
      : { id },
    select: { email: true },
  });
  return user?.email?.trim() || null;
}

/**
 * Load mail SmartCRM already stored for open follow-ups.
 * Does not call Graph — the signed-in person may not own the mailbox.
 */
export async function loadStoredMailForActivities(
  activities: Activity[],
): Promise<Record<string, AttentionStoredMail>> {
  const open = activities.filter(
    (activity) =>
      isFollowUpOpen(activity) &&
      Boolean(activity.OutlookMessageId?.trim() || activity.OutlookConversationId?.trim()),
  );
  if (open.length === 0) return {};

  const messageIds = [
    ...new Set(
      open
        .map((activity) => activity.OutlookMessageId?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const conversationIds = [
    ...new Set(
      open
        .map((activity) => activity.OutlookConversationId?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ];

  try {
    const prisma = getPrisma();
    const rows = await prisma.emailMessageRecord.findMany({
      where: {
        isDeletedInSource: false,
        OR: [
          ...(messageIds.length > 0
            ? [{ id: { in: messageIds } }, { externalMessageId: { in: messageIds } }]
            : []),
          ...(conversationIds.length > 0 ? [{ conversationId: { in: conversationIds } }] : []),
        ],
      },
      select: {
        id: true,
        externalMessageId: true,
        conversationId: true,
        subject: true,
        senderEmail: true,
        recipientEmails: true,
        sentAt: true,
        bodyPreview: true,
        userId: true,
        user: { select: { email: true } },
      },
    });

    const mailboxEmails = new Map<string, string | null>();
    const mails: StoredMailRecord[] = [];
    for (const row of rows) {
      let mailboxEmail = row.user?.email?.trim() || null;
      if (!mailboxEmail && row.userId) {
        if (!mailboxEmails.has(row.userId)) {
          mailboxEmails.set(row.userId, await mailboxEmailForUserId(row.userId));
        }
        mailboxEmail = mailboxEmails.get(row.userId) ?? null;
      }
      mails.push({
        id: row.id,
        externalMessageId: row.externalMessageId,
        conversationId: row.conversationId,
        subject: row.subject,
        senderEmail: row.senderEmail,
        recipientEmails: row.recipientEmails,
        sentAt: row.sentAt.toISOString(),
        bodyPreview: row.bodyPreview,
        mailboxEmail,
      });
    }

    return storedMailByActivityId(open, mails);
  } catch (error) {
    console.warn(
      "[today] stored mail unavailable",
      error instanceof Error ? error.message : error,
    );
    return {};
  }
}
