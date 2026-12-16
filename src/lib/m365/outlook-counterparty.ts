/**
 * Pure counterparty picking for Outlook add-contact.
 * Never treat the mailbox owner (or Standard Bio) as the person to add.
 */

import { extractEmailDomain, isInternalEmail } from "@/lib/domain-rules";
import { extractNormalizedEmails } from "@/lib/mail-creation-helpers";

export type OutlookParty = {
  email: string;
  displayName?: string;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Coerce Office.js / host email fields into a single SMTP address.
 * Hosts sometimes return `"Name" <smtp@domain>`, `address` instead of
 * `emailAddress`, or legacy Exchange DNs without `@` — those must not
 * reach the relationship-card query as a fake counterparty.
 */
export function coerceOutlookSmtpAddress(
  raw: string | null | undefined,
): string {
  if (!raw || typeof raw !== "string") return "";
  const extracted = extractNormalizedEmails(raw);
  if (extracted[0]) return extracted[0];
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes("@") && !trimmed.includes("/")) {
    const bare = trimmed.replace(/^["'<]+|["'>]+$/g, "").trim();
    if (bare.includes("@") && !bare.includes(" ")) return bare;
  }
  return "";
}

function localPart(email: string): string {
  const normalized = normalizeEmail(email);
  const at = normalized.indexOf("@");
  return at > 0 ? normalized.slice(0, at) : "";
}

/** Same mailbox even when UPN and SMTP differ (walter.aker@standard.bio vs onmicrosoft). */
export function isSameMailboxIdentity(left: string, right: string): boolean {
  const a = normalizeEmail(left);
  const b = normalizeEmail(right);
  if (!a || !b) return false;
  if (a === b) return true;

  const localA = localPart(a);
  const localB = localPart(b);
  if (!localA || localA !== localB) return false;

  return isInternalEmail(a) && isInternalEmail(b);
}

export function isMailboxOwnerEmail(
  email: string,
  selfEmails: readonly string[],
): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return selfEmails.some((self) => isSameMailboxIdentity(normalized, self));
}

function isSigningOrAutomatedAddress(email: string): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const domain = extractEmailDomain(normalized);
  if (
    domain === "adobesign.com" ||
    domain === "echosign.com" ||
    domain === "docusign.com" ||
    domain === "docusign.net" ||
    domain.endsWith(".adobesign.com") ||
    domain.endsWith(".docusign.net")
  ) {
    return true;
  }
  const local = localPart(normalized);
  return /^(noreply|no-reply|donotreply|do-not-reply|mailer-daemon|notifications?)$/i.test(
    local,
  );
}

/**
 * Address we can add as a CRM contact from this mail.
 * Skips empty, automated, mailbox owner, and Standard Bio colleagues.
 */
export function isUsableCounterpartyEmail(
  email: string,
  selfEmails: readonly string[] = [],
): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  if (isMailboxOwnerEmail(normalized, selfEmails)) return false;
  if (isInternalEmail(normalized)) return false;
  return !isSigningOrAutomatedAddress(normalized);
}

/**
 * Address the relationship pane can open context for.
 * Allows Standard Bio colleagues (intake shows "colleague", not add-contact).
 * Still skips mailbox owner and signing/automated senders.
 */
export function isRelationshipPartyEmail(
  email: string,
  selfEmails: readonly string[] = [],
): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  if (isMailboxOwnerEmail(normalized, selfEmails)) return false;
  return !isSigningOrAutomatedAddress(normalized);
}

function pickFirstMatchingParty(
  parties: Array<OutlookParty | null | undefined>,
  predicate: (email: string) => boolean,
): OutlookParty | null {
  for (const party of parties) {
    const email = party?.email ? normalizeEmail(party.email) : "";
    if (!email || !predicate(email)) continue;
    return {
      email,
      displayName: party?.displayName?.trim() ?? "",
    };
  }
  return null;
}

/**
 * Prefer the external From/sender. If Outlook reports the mailbox owner as From
 * (Sent Items, New Outlook, Mac), use the first external To/Cc instead.
 */
export function pickOutlookCounterparty(input: {
  from?: OutlookParty | null;
  sender?: OutlookParty | null;
  recipients?: OutlookParty[];
  selfEmails: readonly string[];
}): OutlookParty | null {
  const selfEmails = input.selfEmails.map(normalizeEmail).filter(Boolean);
  const external = (email: string) => isUsableCounterpartyEmail(email, selfEmails);
  return (
    pickFirstMatchingParty([input.from, input.sender], external) ??
    pickFirstMatchingParty(input.recipients ?? [], external)
  );
}

/**
 * Who this mail is with for the Outlook relationship pane.
 * External contacts first; otherwise a Standard Bio colleague From/To.
 */
export function pickOutlookRelationshipParty(input: {
  from?: OutlookParty | null;
  sender?: OutlookParty | null;
  recipients?: OutlookParty[];
  selfEmails: readonly string[];
}): OutlookParty | null {
  const external = pickOutlookCounterparty(input);
  if (external) return external;

  const selfEmails = input.selfEmails.map(normalizeEmail).filter(Boolean);
  const relationship = (email: string) =>
    isRelationshipPartyEmail(email, selfEmails);
  return (
    pickFirstMatchingParty([input.from, input.sender], relationship) ??
    pickFirstMatchingParty(input.recipients ?? [], relationship)
  );
}
