import { isInternalEmail } from "@/lib/domain-rules";

export const SMARTCRM_COMPOSE_ID_PREFIX = "smartcrm-compose:";
export const EMAILS_REFRESH_EVENT = "smartcrm:emails-refresh";

export function dispatchEmailsRefresh(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(EMAILS_REFRESH_EVENT));
  }
}

const ANGLE_EMAIL_RE = /<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>/;
const SIMPLE_EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/**
 * Extract normalized lowercase email addresses from a string or array of strings.
 * Handles comma/semicolon/newline separators and `"Display Name <email@domain>"` formats.
 */
export function extractNormalizedEmails(
  input: string | readonly (string | null | undefined)[] | null | undefined,
): string[] {
  if (!input) return [];
  const rawList = Array.isArray(input) ? input : [input];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of rawList) {
    if (typeof raw !== "string") continue;
    const chunks = raw.split(/[,;\r\n]+/);
    for (const chunk of chunks) {
      const trimmed = chunk.trim();
      if (!trimmed) continue;
      const angle = trimmed.match(ANGLE_EMAIL_RE);
      const candidate = (angle ? angle[1] : trimmed)
        .replace(/^["'<]+|["'>]+$/g, "")
        .trim()
        .toLowerCase();
      if (!candidate || !SIMPLE_EMAIL_RE.test(candidate)) continue;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      result.push(candidate);
    }
  }

  return result;
}

export type ParsedMailRecipients = {
  toEmails: string[];
  ccEmails: string[];
  allRecipientEmails: string[];
};

export function parseEmailAddressList(input: {
  toEmail?: string | null;
  toEmails?: readonly (string | null | undefined)[] | null;
  ccEmail?: string | null;
  ccEmails?: readonly (string | null | undefined)[] | null;
}): ParsedMailRecipients {
  const toEmails = extractNormalizedEmails([
    input.toEmail ?? undefined,
    ...(input.toEmails ?? []),
  ]);
  const toSet = new Set(toEmails);
  const ccEmails = extractNormalizedEmails([
    input.ccEmail ?? undefined,
    ...(input.ccEmails ?? []),
  ]).filter((addr) => !toSet.has(addr));

  return {
    toEmails,
    ccEmails,
    allRecipientEmails: [...toEmails, ...ccEmails],
  };
}

/**
 * Convert HTML body into a clean FS-009 preview string (max 2000 chars).
 */
export function htmlToPlainTextPreview(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 2000);
}

export type MatchedContactCandidate = {
  id: string;
  emails: string[];
  companyId: string | null;
};

/**
 * Choose the primary Contact UUID to store on `EmailMessageRecord.contactId`.
 * All recipient contacts still match via `recipientEmails`; this picks the best primary FK.
 */
export function selectPrimaryContactId(
  matchedContacts: readonly MatchedContactCandidate[],
  explicitContactId?: string | null,
): string | null {
  const explicit = explicitContactId?.trim() || null;
  if (explicit) {
    const found = matchedContacts.find((c) => c.id === explicit);
    if (found) return found.id;
  }

  const external = matchedContacts.find(
    (c) =>
      c.emails.length === 0 ||
      c.emails.some((email) => !isInternalEmail(email)),
  );
  if (external) return external.id;

  return matchedContacts[0]?.id ?? null;
}

/** True when a stored webLink points to an editable Outlook draft compose window. */
export function isDraftComposeWebLink(webLink: string | null | undefined): boolean {
  if (!webLink) return false;
  return webLink.toLowerCase().includes("/mail/deeplink/compose/");
}

/** True when a record was logged locally via deep-link / compose fallback before Graph sync. */
export function isSmartCrmComposeExternalId(
  externalMessageId: string | null | undefined,
): boolean {
  if (!externalMessageId) return false;
  return externalMessageId.startsWith(SMARTCRM_COMPOSE_ID_PREFIX);
}

export function normalizeSubjectForDraftMatch(
  subject: string | null | undefined,
): string {
  return (subject ?? "")
    .trim()
    .toLowerCase()
    .replace(/^(re|fw|fwd|sv|vs):\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Determine whether a newly synced outbound SentItems message corresponds to a
 * SmartCRM-logged draft/compose placeholder so sync upgrades it in place instead of duplicating.
 */
export function doesSentMessageMatchLoggedDraft(input: {
  draft: {
    externalMessageId: string;
    conversationId: string;
    webLink: string | null;
    subject: string;
    recipientEmails: string[];
    sentAt: Date;
  };
  sent: {
    conversationId: string;
    subject: string;
    recipientEmails: string[];
    sentAt: Date;
  };
  maxAgeHours?: number;
}): boolean {
  // 1. Graph-created draft upgraded to SentItems shares the exact Graph conversationId.
  if (
    isDraftComposeWebLink(input.draft.webLink) &&
    input.draft.conversationId &&
    input.draft.conversationId === input.sent.conversationId
  ) {
    return true;
  }

  // 2. Local deep-link compose fallback matches by time window + recipient overlap + subject.
  if (!isSmartCrmComposeExternalId(input.draft.externalMessageId)) {
    return false;
  }

  const maxAgeMs = (input.maxAgeHours ?? 48) * 60 * 60 * 1000;
  const deltaMs = input.sent.sentAt.getTime() - input.draft.sentAt.getTime();
  // Allow slight clock skew (-5 min) up to maxAgeMs after draft creation.
  if (deltaMs < -5 * 60 * 1000 || deltaMs > maxAgeMs) {
    return false;
  }

  const draftRecipients = new Set(
    input.draft.recipientEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
  );
  const sentRecipients = input.sent.recipientEmails
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const hasRecipientOverlap = sentRecipients.some((addr) =>
    draftRecipients.has(addr),
  );
  if (!hasRecipientOverlap) {
    return false;
  }

  const draftSubj = normalizeSubjectForDraftMatch(input.draft.subject);
  const sentSubj = normalizeSubjectForDraftMatch(input.sent.subject);
  if (!draftSubj || draftSubj === "(no subject)") return true;
  return draftSubj === sentSubj;
}
