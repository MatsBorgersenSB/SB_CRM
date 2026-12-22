import type { Activity } from "@/types/activity";
import type { AttentionStoredMail } from "@/types/attention-item";

export const COMMITMENT_ACTION_LABEL = "Mark done";

export type StoredMailRecord = AttentionStoredMail & {
  externalMessageId: string;
  conversationId: string;
};

/** Outlook only opens mail that lives in the signed-in person's mailbox. */
export function canOpenStoredMailInOutlook(
  mail: Pick<AttentionStoredMail, "mailboxEmail"> | null | undefined,
  sessionEmail?: string | null,
): boolean {
  const owner = mail?.mailboxEmail?.trim().toLowerCase();
  const session = sessionEmail?.trim().toLowerCase();
  return Boolean(owner && session && owner === session);
}

/**
 * Match a commitment to mail SmartCRM already stored.
 * Prefer the activity's Outlook message id, then the conversation.
 */
export function matchStoredMailForActivity(
  activity: Pick<Activity, "OutlookMessageId" | "OutlookConversationId">,
  mails: StoredMailRecord[],
): StoredMailRecord | null {
  const messageId = activity.OutlookMessageId?.trim();
  if (messageId) {
    const byId = mails.find(
      (mail) => mail.id === messageId || mail.externalMessageId === messageId,
    );
    if (byId) return byId;
  }

  const conversationId = activity.OutlookConversationId?.trim();
  if (!conversationId) return null;

  const thread = mails
    .filter((mail) => mail.conversationId === conversationId)
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return thread[0] ?? null;
}

export function storedMailByActivityId(
  activities: Array<
    Pick<Activity, "ActivityID" | "OutlookMessageId" | "OutlookConversationId">
  >,
  mails: StoredMailRecord[],
): Record<string, AttentionStoredMail> {
  const byActivity: Record<string, AttentionStoredMail> = {};
  for (const activity of activities) {
    const match = matchStoredMailForActivity(activity, mails);
    if (!match) continue;
    byActivity[activity.ActivityID] = {
      id: match.id,
      subject: match.subject,
      senderEmail: match.senderEmail,
      recipientEmails: match.recipientEmails,
      sentAt: match.sentAt,
      bodyPreview: match.bodyPreview,
      mailboxEmail: match.mailboxEmail,
    };
  }
  return byActivity;
}
