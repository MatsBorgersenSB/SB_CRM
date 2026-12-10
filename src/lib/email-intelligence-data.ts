import { getPrisma } from "@/lib/prisma";
import { resolveOpportunityId } from "@/lib/meeting-intelligence-data";
import { isExternalEmail, isInternalEmail } from "@/lib/domain-rules";
import { findPrismaContactByIdOrEmail } from "@/lib/resolve-contact-route";
import { isOpportunityEligibleCompany } from "@/lib/company-classification";
import type { CompanyType } from "@/types/company-type";
import {
  extractEmailCommitments,
  gradeEmailSentiment,
} from "@/lib/email-sentiment";
import { extractCorrespondenceActionSignals } from "@/lib/correspondence-action-signals";
import { messageIdVariants, toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import type { Prisma, SentimentGrade } from "@/generated/prisma";
import type { IngestedSmartDoc } from "@/lib/smartdocs-ingestion";

export type EmailAttachmentDto = {
  id: string;
  name: string;
  mimeType: string | null;
  sizeBytes: number | null;
  source: string;
  hasContent: boolean;
  /** True when the file lives in SharePoint (opens in SharePoint; cannot be framed inline). */
  inSharePoint?: boolean;
  downloadUrl: string;
};

export type EmailMessageIntelligenceDto = {
  id: string;
  externalMessageId: string;
  conversationId: string;
  opportunityId: string | null;
  opportunityName: string | null;
  opportunityCode: string | null;
  projectId: string | null;
  projectName: string | null;
  contactId: string | null;
  contactName: string | null;
  /** Company of the linked contact — null when the contact has none (never guessed). */
  companyId?: string | null;
  /** Public tracking code (CO-…) used in routes — null until the company has one. */
  companyCode?: string | null;
  companyName?: string | null;
  /** True only when the company is typed Customer / Prospect / Offtaker (opportunity-eligible). */
  companySellTo?: boolean;
  /** Current email addresses on the linked contact — lets mail triage see a corrected address. */
  contactEmails?: string[];
  /** When someone marked this conversation "no reply needed" (same value on every message of the thread). */
  handledAt?: string | null;
  /** Primary phone from linked contact — empty when unknown (Reality First). */
  contactPhone: string | null;
  subject: string;
  bodyPreview: string | null;
  webLink: string | null;
  senderEmail: string;
  recipientEmails: string[];
  sentAt: string;
  sentiment: SentimentGrade;
  isOutbound: boolean;
  /** Domain-rules classification (Gap 5). */
  senderIsInternal: boolean;
  senderIsExternal: boolean;
  /** True when every participant domain is internal (privacy / noise filter cue). */
  isInternalOnly: boolean;
  recipientDomains: Array<{ email: string; isInternal: boolean; isExternal: boolean }>;
  m365CategoryName: string | null;
  isDeletedInSource: boolean;
  deletedAtInSource: string | null;
  createdAt: string;
  attachments: EmailAttachmentDto[];
  /** Correspondence control ledger — null when attachments were never synced. */
  attachmentLedger: EmailAttachmentLedgerDto | null;
  /** Outlook flag captured at ingest — null when unknown. */
  hasAttachments: boolean | null;
};

export type EmailAttachmentLedgerDto = {
  status: "none" | "complete" | "partial" | "unfiled" | "failed";
  expected: number;
  filed: number;
  skipped: Array<{ name: string; reason: string }>;
  originalStored: boolean;
  syncedAt: string | null;
};

function toAttachmentLedger(message: {
  attachmentSyncStatus?: string | null;
  attachmentsExpected?: number | null;
  attachmentsFiled?: number | null;
  attachmentsSkipped?: unknown;
  attachmentSyncedAt?: Date | null;
  originalMimeStored?: boolean;
}): EmailAttachmentLedgerDto | null {
  const status = message.attachmentSyncStatus;
  if (
    status !== "none" &&
    status !== "complete" &&
    status !== "partial" &&
    status !== "unfiled" &&
    status !== "failed"
  ) {
    return null;
  }
  const skipped = Array.isArray(message.attachmentsSkipped)
    ? (message.attachmentsSkipped as Array<{ name?: unknown; reason?: unknown }>)
        .filter((row) => typeof row?.name === "string")
        .map((row) => ({ name: String(row.name), reason: String(row.reason ?? "") }))
    : [];
  return {
    status,
    expected: message.attachmentsExpected ?? 0,
    filed: message.attachmentsFiled ?? 0,
    skipped,
    originalStored: Boolean(message.originalMimeStored),
    syncedAt: message.attachmentSyncedAt?.toISOString() ?? null,
  };
}

export type EmailThreadSummary = {
  conversationId: string;
  subject: string;
  messageCount: number;
  latestSentAt: string;
  takeaways: string[];
  riskAlerts: string[];
  sentimentMix: Record<SentimentGrade, number>;
};

function contactDisplayName(contact: {
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
} | null): string | null {
  if (!contact) return null;
  return (
    contact.fullName?.trim() ||
    `${contact.firstName ?? ""} ${contact.lastName ?? ""}`.trim() ||
    null
  );
}

function toAttachmentDto(doc: {
  id: string;
  name: string;
  mimeType: string | null;
  sizeBytes: number | null;
  source: string;
  contentBase64?: string | null;
  sharepointItemId?: string | null;
}): EmailAttachmentDto {
  return {
    id: doc.id,
    name: doc.name,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    source: doc.source,
    hasContent:
      Boolean(doc.contentBase64) ||
      Boolean(doc.sharepointItemId) ||
      (doc.sizeBytes ?? 0) > 0,
    inSharePoint: !doc.contentBase64 && Boolean(doc.sharepointItemId),
    downloadUrl: `/api/documents/${encodeURIComponent(doc.id)}/download`,
  };
}

function contactPrimaryPhone(phoneNumbers: unknown): string | null {
  if (!Array.isArray(phoneNumbers) || phoneNumbers.length === 0) return null;
  const typed = phoneNumbers.filter(
    (entry): entry is { number?: string; type?: string; isPrimary?: boolean } =>
      Boolean(entry && typeof entry === "object"),
  );
  const mobile = typed.find((entry) => /mobile|cell/i.test(entry.type ?? ""));
  if (mobile?.number?.trim()) return mobile.number.trim();
  const primary = typed.find((entry) => entry.isPrimary);
  if (primary?.number?.trim()) return primary.number.trim();
  const first = typed[0]?.number?.trim();
  return first || null;
}

const emailMessageInclude = {
  contact: {
    select: {
      fullName: true,
      firstName: true,
      lastName: true,
      phoneNumbers: true,
      emails: true,
      company: {
        select: { id: true, code: true, name: true, types: true, companyType: true },
      },
    },
  },
  opportunity: {
    select: { id: true, name: true, code: true },
  },
  documents: {
    select: {
      id: true,
      name: true,
      mimeType: true,
      sizeBytes: true,
      source: true,
      sharepointItemId: true,
    },
    orderBy: { name: "asc" as const },
  },
};

function toEmailDto(message: {
  id: string;
  externalMessageId: string;
  conversationId: string;
  opportunityId: string | null;
  projectId: string | null;
  projectName: string | null;
  contactId: string | null;
  subject: string;
  bodyPreview: string | null;
  webLink: string | null;
  senderEmail: string;
  recipientEmails: string[];
  sentAt: Date;
  sentiment: SentimentGrade;
  isOutbound: boolean;
  m365CategoryName: string | null;
  isDeletedInSource: boolean;
  deletedAtInSource: Date | null;
  createdAt: Date;
  hasAttachments?: boolean | null;
  attachmentSyncStatus?: string | null;
  attachmentsExpected?: number | null;
  attachmentsFiled?: number | null;
  attachmentsSkipped?: unknown;
  attachmentSyncedAt?: Date | null;
  originalMimeStored?: boolean;
  contact: {
    fullName: string | null;
    firstName: string | null;
    lastName: string | null;
    phoneNumbers: unknown;
    emails?: unknown;
    company?: {
      id: string;
      code: string | null;
      name: string;
      types?: string[];
      companyType?: string | null;
    } | null;
  } | null;
  opportunity: {
    id: string;
    name: string;
    code: string | null;
  } | null;
  documents: Array<{
    id: string;
    name: string;
    mimeType: string | null;
    sizeBytes: number | null;
    source: string;
    contentBase64?: string | null;
    sharepointItemId?: string | null;
  }>;
}): EmailMessageIntelligenceDto {
  const senderIsInternal = isInternalEmail(message.senderEmail);
  const senderIsExternal = isExternalEmail(message.senderEmail);
  const recipientEmails = message.recipientEmails ?? [];
  const recipientDomains = recipientEmails.map((email) => ({
    email,
    isInternal: isInternalEmail(email),
    isExternal: isExternalEmail(email),
  }));
  const participantEmails = [message.senderEmail, ...recipientEmails];
  const isInternalOnly =
    participantEmails.length > 0 &&
    participantEmails.every((address) => isInternalEmail(address));

  return {
    id: message.id,
    externalMessageId: message.externalMessageId,
    conversationId: message.conversationId,
    opportunityId: message.opportunityId,
    opportunityName: message.opportunity?.name ?? null,
    opportunityCode: message.opportunity?.code ?? null,
    projectId: message.projectId,
    projectName: message.projectName,
    contactId: message.contactId,
    contactName: contactDisplayName(message.contact),
    companyId: message.contact?.company?.id ?? null,
    companyCode: message.contact?.company?.code ?? null,
    companyName: message.contact?.company?.name ?? null,
    companySellTo: message.contact?.company
      ? isOpportunityEligibleCompany({
          CompanyTypes: (message.contact.company.types ?? []) as CompanyType[],
          companyType: message.contact.company.companyType ?? undefined,
          Status: "Active",
        })
      : false,
    contactEmails: contactEmailsFromJson(message.contact?.emails),
    contactPhone: contactPrimaryPhone(message.contact?.phoneNumbers),
    subject: message.subject,
    bodyPreview: message.bodyPreview,
    webLink: message.webLink,
    senderEmail: message.senderEmail,
    recipientEmails,
    sentAt: message.sentAt.toISOString(),
    sentiment: message.sentiment,
    isOutbound: message.isOutbound,
    senderIsInternal,
    senderIsExternal,
    isInternalOnly,
    recipientDomains,
    // Only surface intentional tags (intent:…); hide legacy sync pollution.
    m365CategoryName: message.m365CategoryName?.startsWith("intent:")
      ? message.m365CategoryName.slice("intent:".length) || null
      : null,
    isDeletedInSource: message.isDeletedInSource,
    deletedAtInSource: message.deletedAtInSource?.toISOString() ?? null,
    createdAt: message.createdAt.toISOString(),
    attachments: message.documents.map(toAttachmentDto),
    attachmentLedger: toAttachmentLedger(message),
    hasAttachments: message.hasAttachments ?? null,
  };
}

export type OutlookMessageSeedInput = {
  externalMessageId: string;
  subject?: string;
  senderEmail?: string;
  recipientEmails?: string[];
  sentAt?: string;
  bodyPreview?: string;
  webLink?: string;
  isOutbound?: boolean;
};

/** Office.js compose may pass subject as a non-string; never call .trim on it raw. */
function coerceMailSubject(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || "(no subject)";
  }
  if (value == null) return "(no subject)";
  if (typeof value === "object") return "(no subject)";
  const asString = String(value).trim();
  return asString || "(no subject)";
}

function coerceOptionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

async function upsertSeededOutlookMessage(
  contact: { id: string; emails: unknown },
  conversationId: string,
  seed: OutlookMessageSeedInput,
  links?: {
    opportunityId?: string | null;
    projectId?: string | null;
    projectName?: string | null;
    m365CategoryName?: string | null;
  },
): Promise<boolean> {
  const prisma = getPrisma();
  const addresses = contactEmailsFromJson(contact.emails);
  const externalMessageId = toGraphRestMessageId(seed.externalMessageId);
  if (!externalMessageId || !conversationId.trim()) return false;

  const variants = messageIdVariants(seed.externalMessageId);
  if (variants.length > 1) {
    const legacyRow = await prisma.emailMessageRecord.findFirst({
      where: { externalMessageId: { in: variants } },
      select: { id: true, externalMessageId: true },
    });
    if (legacyRow && legacyRow.externalMessageId !== externalMessageId) {
      await prisma.emailMessageRecord
        .update({
          where: { id: legacyRow.id },
          data: { externalMessageId },
        })
        .catch(() => undefined);
    }
  }

  const isOutbound = Boolean(seed.isOutbound);
  const explicitSender = seed.senderEmail?.trim().toLowerCase() || "";
  const explicitRecipients = (seed.recipientEmails ?? [])
    .map((address) => address.trim().toLowerCase())
    .filter(Boolean);
  const hasExplicitParticipants = Boolean(explicitSender || explicitRecipients.length > 0);
  const addressSet = new Set(addresses.map((addr) => addr.trim().toLowerCase()).filter(Boolean));

  const contactParticipates =
    !hasExplicitParticipants ||
    addressSet.size === 0 ||
    (explicitSender && addressSet.has(explicitSender)) ||
    explicitRecipients.some((addr) => addressSet.has(addr));

  let resolvedContactId: string | null = contactParticipates ? contact.id : null;
  if (!contactParticipates) {
    const externalParticipants = (
      isOutbound
        ? [...explicitRecipients, explicitSender]
        : [explicitSender, ...explicitRecipients]
    ).filter((addr) => Boolean(addr && addr.includes("@") && !isInternalEmail(addr)));
    for (const candidate of externalParticipants) {
      const matched = await findPrismaContactByIdOrEmail(candidate).catch(() => null);
      if (matched?.id) {
        resolvedContactId = matched.id;
        break;
      }
    }
    const hasLinkIntent =
      links?.opportunityId !== undefined || links?.projectId !== undefined;
    if (!resolvedContactId && !hasLinkIntent) {
      return false;
    }
  }

  const senderEmail =
    explicitSender ||
    (isOutbound ? "" : addresses[0]) ||
    "";
  const recipientEmails = explicitRecipients.length
    ? explicitRecipients
    : isOutbound
      ? addresses
      : addresses.filter((address) => address !== senderEmail);
  const sentAt = seed.sentAt ? new Date(seed.sentAt) : new Date();
  const subject = coerceMailSubject(seed.subject);
  const bodyPreview = coerceOptionalTrimmedString(seed.bodyPreview);
  const webLink = coerceOptionalTrimmedString(seed.webLink);

  await prisma.emailMessageRecord.upsert({
    where: { externalMessageId },
    create: {
      externalMessageId,
      conversationId,
      contactId: resolvedContactId,
      subject,
      bodyPreview: bodyPreview ? bodyPreview.slice(0, 2000) : null,
      webLink: webLink ?? null,
      senderEmail: senderEmail || addresses[0] || "unknown@smartcrm.local",
      recipientEmails,
      sentAt: Number.isNaN(sentAt.getTime()) ? new Date() : sentAt,
      sentiment: gradeEmailSentiment(subject, bodyPreview),
      isOutbound,
      opportunityId: links?.opportunityId ?? null,
      projectId: links?.projectId ?? null,
      projectName: links?.projectName ?? null,
      m365CategoryName: links?.m365CategoryName ?? null,
    },
    update: {
      conversationId,
      ...(resolvedContactId ? { contactId: resolvedContactId } : {}),
      ...(subject !== "(no subject)" ? { subject } : {}),
      ...(bodyPreview ? { bodyPreview: bodyPreview.slice(0, 2000) } : {}),
      ...(webLink ? { webLink } : {}),
      ...(senderEmail ? { senderEmail } : {}),
      ...(recipientEmails.length > 0 ? { recipientEmails } : {}),
      isOutbound,
      ...(links?.opportunityId !== undefined ? { opportunityId: links.opportunityId } : {}),
      ...(links?.projectId !== undefined ? { projectId: links.projectId } : {}),
      ...(links?.projectName !== undefined ? { projectName: links.projectName } : {}),
      ...(links?.m365CategoryName !== undefined
        ? { m365CategoryName: links.m365CategoryName }
        : {}),
    },
  });
  return true;
}

function contactEmailsFromJson(emails: unknown): string[] {
  if (!Array.isArray(emails)) return [];
  return [
    ...new Set(
      emails
        .map((entry) => {
          if (!entry || typeof entry !== "object") return "";
          const address = (entry as { address?: unknown }).address;
          return typeof address === "string" ? address.trim().toLowerCase() : "";
        })
        .filter(Boolean),
    ),
  ];
}

/**
 * Resolve CRM contact UUID from route key (UUID, CT-… tracking code, or email).
 */
export async function resolveContactIdForEmails(
  contactKey: string,
): Promise<string | null> {
  const prismaContact = await findPrismaContactByIdOrEmail(contactKey);
  return prismaContact?.id ?? null;
}

/**
 * Build a SmartAssist thread summary from message evidence (advisory only).
 */
export function buildEmailThreadSummary(
  messages: EmailMessageIntelligenceDto[],
): EmailThreadSummary | null {
  if (messages.length === 0) return null;

  const sorted = [...messages].sort(
    (a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime(),
  );
  const latest = sorted[sorted.length - 1]!;
  const sentimentMix: Record<SentimentGrade, number> = {
    positive: 0,
    neutral: 0,
    cautious: 0,
    negative: 0,
  };
  for (const message of sorted) {
    sentimentMix[message.sentiment] += 1;
  }

  const takeaways: string[] = [];
  const riskAlerts: string[] = [];

  const subjects = new Set(sorted.map((m) => m.subject.replace(/^Re:\s*/i, "").trim()));
  takeaways.push(
    `Thread covers: ${[...subjects].slice(0, 2).join("; ") || latest.subject}.`,
  );

  if (sentimentMix.positive > 0) {
    takeaways.push("Positive commercial progress signals appear in outbound/inbound exchange.");
  }
  if (sorted.some((m) => /capex|payback|contract|power/i.test(`${m.subject} ${m.bodyPreview ?? ""}`))) {
    takeaways.push(
      "Open commercial topics include CAPEX payback, site power requirements, and/or contract review.",
    );
  }

  const attachmentCount = sorted.reduce((sum, m) => sum + m.attachments.length, 0);
  if (attachmentCount > 0) {
    takeaways.push(`${attachmentCount} commercial attachment(s) linked from Outlook.`);
  }

  if (sentimentMix.cautious > 0 || sentimentMix.negative > 0) {
    riskAlerts.push(
      "Cautious or negative tone detected — validate unresolved objections before next gate.",
    );
  }
  if (sentimentMix.negative > 0) {
    riskAlerts.push("Negative sentiment present — elevated disengagement / deal-risk alert.");
  }

  const lastInbound = [...sorted].reverse().find((m) => !m.isOutbound);
  if (lastInbound && (lastInbound.sentiment === "cautious" || lastInbound.sentiment === "negative")) {
    riskAlerts.push(
      `Latest customer reply (${lastInbound.senderEmail}) is ${lastInbound.sentiment} — follow up promptly to prevent stall.`,
    );
  }

  const signals = extractCorrespondenceActionSignals(
    sorted.map((message) => ({
      id: message.id,
      conversationId: message.conversationId,
      subject: message.subject,
      bodyPreview: message.bodyPreview,
      sentAt: message.sentAt,
      isOutbound: message.isOutbound,
    })),
  );
  for (const ask of signals.actionAsks.slice(0, 2)) {
    const tone =
      ask.sentiment !== "neutral" ? ` [${ask.sentiment}]` : "";
    takeaways.push(`Action requested in mail${tone}: ${ask.excerpt}`);
  }
  for (const promise of signals.openPromises.slice(0, 2)) {
    takeaways.push(`Open promise in our outbound mail: ${promise.excerpt}`);
  }
  for (const followUp of signals.proposalFollowUps.slice(0, 2)) {
    riskAlerts.push(
      followUp.kind === "proposal_requested"
        ? `Proposal/quote requested ${followUp.daysSince} days ago with no reply — follow-up required.`
        : `Proposal/quotation sent ${followUp.daysSince} days ago with no reply — follow-up required.`,
    );
  }

  // Commitment cues from previews (advisory).
  const commitmentCues = sorted.flatMap((message) =>
    extractEmailCommitments(message.subject, message.bodyPreview, message.isOutbound),
  );
  for (const cue of commitmentCues.slice(0, 2)) {
    if (cue.kind === "deadline") {
      takeaways.push(`Deadline language detected: ${cue.text}`);
    }
  }

  const daysSinceLatest =
    (Date.now() - new Date(latest.sentAt).getTime()) / (1000 * 60 * 60 * 24);
  if (daysSinceLatest >= 5 && latest.isOutbound) {
    riskAlerts.push(
      "No inbound reply after outbound message for 5+ days — possible disengagement risk.",
    );
  }

  if (riskAlerts.length === 0) {
    takeaways.push("No elevated disengagement risk from current sentiment evidence.");
  }

  return {
    conversationId: latest.conversationId,
    subject: latest.subject.replace(/^Re:\s*/i, "").trim() || latest.subject,
    messageCount: sorted.length,
    latestSentAt: latest.sentAt,
    takeaways,
    riskAlerts,
    sentimentMix,
  };
}

export type SyncedMailSummary = {
  /** Synced, non-deleted messages across the whole mailbox sync. */
  messageCount: number;
  /** ISO timestamp of the most recent synced message, if any. */
  latestSentAt: string | null;
};

/**
 * How much Outlook mail SmartCRM already holds. Cheap: one count, one
 * max. Used by surfaces that would otherwise claim "nothing here yet"
 * while the mail sync is full of relationship evidence.
 */
export async function readSyncedMailSummary(): Promise<SyncedMailSummary> {
  try {
    const prisma = getPrisma();
    const [messageCount, latest] = await Promise.all([
      prisma.emailMessageRecord.count({ where: { isDeletedInSource: false } }),
      prisma.emailMessageRecord.findFirst({
        where: { isDeletedInSource: false },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true },
      }),
    ]);
    return { messageCount, latestSentAt: latest?.sentAt.toISOString() ?? null };
  } catch {
    return { messageCount: 0, latestSentAt: null };
  }
}

/**
 * Most recent synced mail that SmartCRM already understands (linked to a contact,
 * opportunity or project). Internal-only threads are left out — they are not CRM knowledge.
 */
export async function readRecentLinkedEmails(
  limit = 50,
): Promise<EmailMessageIntelligenceDto[]> {
  try {
    const prisma = getPrisma();
    const messages = await prisma.emailMessageRecord.findMany({
      where: {
        OR: [
          { contactId: { not: null } },
          { opportunityId: { not: null } },
          { projectId: { not: null } },
        ],
      },
      include: emailMessageInclude,
      orderBy: { sentAt: "desc" },
      take: limit * 2,
    });
    const dtos = messages.map(toEmailDto).slice(0, limit);
    const handled = await readHandledConversations(dtos.map((dto) => dto.conversationId));
    return dtos.map((dto) => ({ ...dto, handledAt: handled.get(dto.conversationId) ?? null }));
  } catch {
    return [];
  }
}

/** When each conversation was marked "no reply needed". Quiet if the table is not migrated yet. */
async function readHandledConversations(
  conversationIds: readonly string[],
): Promise<Map<string, string>> {
  const handled = new Map<string, string>();
  if (conversationIds.length === 0) return handled;
  try {
    const rows = await getPrisma().mailThreadHandled.findMany({
      where: { conversationId: { in: [...new Set(conversationIds)] } },
      select: { conversationId: true, handledAt: true },
    });
    for (const row of rows) handled.set(row.conversationId, row.handledAt.toISOString());
  } catch (error) {
    console.warn("[mail] handled-thread lookup failed — run npm run db:migrate", error);
  }
  return handled;
}

/** "No reply needed" — the ask stays quiet until a newer message arrives. */
export async function markConversationHandled(
  conversationId: string,
  handledBy?: string | null,
): Promise<string> {
  const row = await getPrisma().mailThreadHandled.upsert({
    where: { conversationId },
    create: { conversationId, handledBy: handledBy?.trim() || null },
    update: { handledAt: new Date(), handledBy: handledBy?.trim() || null },
  });
  return row.handledAt.toISOString();
}

export async function clearConversationHandled(conversationId: string): Promise<void> {
  await getPrisma().mailThreadHandled.deleteMany({ where: { conversationId } });
}

const GENERIC_MAIL_STOPWORDS = new Set([
  "project",
  "prosjekt",
  "development",
  "utvikling",
  "pyrolysis",
  "pyrolyse",
  "pyrolyseanlegg",
  "plant",
  "anlegg",
  "system",
  "complete",
  "turnkey",
  "standard",
  "biogas",
  "biogass",
  "biogassanlegg",
  "biokull",
  "biochar",
  "energy",
  "energi",
  "thermal",
  "heat",
  "holding",
  "group",
  "norway",
  "norge",
  "nordic",
  "industri",
  "industrier",
  "services",
  "solutions",
  "technology",
  "teknologi",
  "partner",
  "customer",
  "supplier",
  "offtake",
  "with",
  "from",
  "line",
  "linje",
]);

/**
 * Extract distinctive site, project, code, and counterparty keywords that safely
 * identify internal (@standard.bio ↔ @standard.bio) and unlinked external mail threads
 * belonging to a project or development opportunity.
 */
export function extractDistinctiveMailKeywords(
  names: Array<string | null | undefined>,
  explicitKeywords?: readonly string[],
): string[] {
  const out = new Set<string>();

  for (const kw of explicitKeywords ?? []) {
    const trimmed = kw.trim();
    if (trimmed.length >= 4) out.add(trimmed);
  }

  for (const rawName of names) {
    if (!rawName?.trim()) continue;
    const cleaned = rawName.trim();

    // Keep explicit deal/project codes like PL-1044
    for (const codeMatch of cleaned.matchAll(/\b(?:PL|PRJ)-\d{3,6}\b/gi)) {
      out.add(codeMatch[0]);
    }

    // Multi-word compound names like "Vest Biogass" / "Vest Biogas"
    if (/vest\s+biogass?/i.test(cleaned)) {
      out.add("Vest Biogass");
      out.add("Vest Biogas");
    }

    const tokens = cleaned
      .replace(/[()[\],./:—–-]+/g, " ")
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 4);

    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (GENERIC_MAIL_STOPWORDS.has(lower)) continue;
      if (/^(?:as|ab|asa|ltd|inc|gmbh|oy|aps|sa|bv|nv)$/i.test(lower)) continue;
      out.add(token);
      if (lower === "hornindal") out.add("Honindal");
      if (lower === "honindal") out.add("Hornindal");
      if (lower === "antec") out.add("Antech");
      if (lower === "antech") out.add("Antec");
    }
  }

  return [...out];
}

/**
 * Load EmailMessageRecord rows for an opportunity, oldest → newest within threads.
 * Includes direct opportunityId matches, unlinked correspondence with the
 * opportunity's stakeholder roster (clients & subsuppliers), internal (@standard.bio)
 * and external threads matching distinctive project/site keywords, same-thread replies,
 * and company contacts when this is the company's sole open opportunity.
 */
export async function readEmailsForOpportunity(
  opportunityKey: string,
): Promise<EmailMessageIntelligenceDto[]> {
  const prisma = getPrisma();
  const opportunityId = await resolveOpportunityId(opportunityKey);
  if (!opportunityId) return [];

  const [opportunity, directConvRows] = await Promise.all([
    prisma.opportunity
      .findUnique({
        where: { id: opportunityId },
        select: {
          id: true,
          code: true,
          name: true,
          dealModel: true,
          companyId: true,
          team: true,
          company: {
            select: {
              name: true,
              contacts: {
                where: { status: "active" },
                select: { id: true, emails: true },
              },
              _count: { select: { opportunities: { where: { status: "open" } } } },
            },
          },
        },
      })
      .catch(() => null),
    prisma.emailMessageRecord
      .findMany({
        where: { opportunityId, isDeletedInSource: false },
        select: { conversationId: true },
      })
      .catch(() => []),
  ]);

  const orClauses: Prisma.EmailMessageRecordWhereInput[] = [{ opportunityId }];

  const linkedConversationIds = [
    ...new Set(directConvRows.map((row) => row.conversationId).filter(Boolean)),
  ];
  if (linkedConversationIds.length > 0) {
    orClauses.push({
      opportunityId: null,
      conversationId: { in: linkedConversationIds },
    });
  }

  if (opportunity) {
    const rawTeam = Array.isArray(opportunity.team) ? opportunity.team : [];
    const teamContactRefs = rawTeam
      .map((entry) =>
        entry && typeof entry === "object" && "contactId" in entry
          ? String((entry as { contactId?: unknown }).contactId ?? "").trim()
          : "",
      )
      .filter(Boolean);

    const teamContactPrefixes = teamContactRefs
      .map((ref) => {
        const match = ref.match(/^CT-([0-9A-F]{6,12})$/i);
        return match ? match[1].toLowerCase() : null;
      })
      .filter((p): p is string => Boolean(p));

    const teamUuids = teamContactRefs.filter((ref) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(ref),
    );

    let rosterContacts: Array<{ id: string; emails: unknown }> = [];
    if (teamUuids.length > 0 || teamContactPrefixes.length > 0) {
      rosterContacts = await prisma.contact
        .findMany({
          where: {
            OR: [
              ...(teamUuids.length > 0 ? [{ id: { in: teamUuids } }] : []),
              ...teamContactPrefixes.map((prefix) => ({
                id: { startsWith: prefix },
              })),
            ],
          },
          select: { id: true, emails: true },
        })
        .catch(() => []);
    }

    const soleCompanyDeal =
      (opportunity.company?._count?.opportunities ?? 0) <= 1;
    const eligibleContacts = [
      ...rosterContacts,
      ...(soleCompanyDeal ? (opportunity.company?.contacts ?? []) : []),
    ];

    const contactIds = [...new Set(eligibleContacts.map((c) => c.id))];
    const addresses = [
      ...new Set(eligibleContacts.flatMap((c) => contactEmailsFromJson(c.emails))),
    ];

    if (contactIds.length > 0) {
      orClauses.push({ opportunityId: null, contactId: { in: contactIds } });
    }
    if (addresses.length > 0) {
      orClauses.push({ opportunityId: null, senderEmail: { in: addresses } });
      orClauses.push({
        opportunityId: null,
        recipientEmails: { hasSome: addresses },
      });
    }

    // Catch internal (@standard.bio) and unlinked external correspondence mentioning
    // distinctive project/site keywords when this is a BOO deal or sole company opportunity.
    if (opportunity.dealModel === "boo" || soleCompanyDeal) {
      const keywords = extractDistinctiveMailKeywords([
        opportunity.name,
        opportunity.code,
        soleCompanyDeal ? opportunity.company?.name : null,
      ]);
      for (const kw of keywords) {
        orClauses.push({
          opportunityId: null,
          subject: { contains: kw, mode: "insensitive" },
        });
        orClauses.push({
          opportunityId: null,
          bodyPreview: { contains: kw, mode: "insensitive" },
        });
      }
    }
  }

  const initialMessages = await prisma.emailMessageRecord.findMany({
    where: {
      isDeletedInSource: false,
      OR: orClauses,
    },
    include: emailMessageInclude,
    orderBy: [{ conversationId: "asc" }, { sentAt: "asc" }],
  });

  // Expand to full conversation threads so internal forwards and replies on matched threads are never split.
  const allConvIds = [
    ...new Set(initialMessages.map((m) => m.conversationId).filter(Boolean)),
  ];
  const initialIds = new Set(initialMessages.map((m) => m.id));
  const threadSiblings =
    allConvIds.length > 0
      ? await prisma.emailMessageRecord
          .findMany({
            where: {
              isDeletedInSource: false,
              conversationId: { in: allConvIds },
              id: { notIn: [...initialIds] },
            },
            include: emailMessageInclude,
          })
          .catch(() => [])
      : [];

  const combined = [...initialMessages, ...threadSiblings].sort(
    (a, b) =>
      a.conversationId.localeCompare(b.conversationId) ||
      a.sentAt.getTime() - b.sentAt.getTime(),
  );

  return combined.map(toEmailDto);
}

/**
 * Load EmailMessageRecord rows linked to or matching a project workspace — including
 * direct project links, linked deal correspondence, related organization / stakeholder
 * correspondence, and internal (@standard.bio ↔ @standard.bio) discussions matching
 * project/site keywords.
 */
export async function readEmailsForProject(
  projectId: string,
): Promise<EmailMessageIntelligenceDto[]> {
  const id = projectId.trim();
  if (!id) return [];

  const prisma = getPrisma();
  const { readProjectById } = await import("@/lib/project-db");
  const project = await readProjectById(id).catch(() => null);

  const orClauses: Prisma.EmailMessageRecordWhereInput[] = [{ projectId: id }];

  if (project) {
    if (project.name?.trim()) {
      orClauses.push({
        projectName: { equals: project.name.trim(), mode: "insensitive" },
      });
    }

    if (project.linkedDealId?.trim()) {
      const oppUuid = await resolveOpportunityId(project.linkedDealId.trim());
      if (oppUuid) {
        orClauses.push({ opportunityId: oppUuid });
      }
    }

    // Collect related company refs and external stakeholder contact refs
    const companyRefs = [
      ...new Set(
        [
          project.linkedCompanyId,
          ...(project.relatedOrganizations ?? []).map((org) => org.companyId),
        ]
          .map((c) => c?.trim())
          .filter((c): c is string => Boolean(c)),
      ),
    ];

    const stakeholderContactRefs = [
      ...new Set(
        [
          ...(project.projectStakeholders ?? []).map((s) => s.contactId),
          ...(project.team ?? []).map((m) => m.contactId),
        ]
          .map((c) => c?.trim())
          .filter((c): c is string => Boolean(c)),
      ),
    ];

    const contactPrefixes = stakeholderContactRefs
      .map((ref) => {
        const match = ref.match(/^CT-([0-9A-F]{6,12})$/i);
        return match ? match[1].toLowerCase() : null;
      })
      .filter((p): p is string => Boolean(p));
    const contactUuids = stakeholderContactRefs.filter((ref) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(ref),
    );

    const companyCodes = companyRefs.filter((ref) => /^CO-\d+/i.test(ref));
    const companyUuids = companyRefs.filter((ref) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(ref),
    );

    const [relatedCompanies, rosterContacts] = await Promise.all([
      companyCodes.length > 0 || companyUuids.length > 0
        ? prisma.company
            .findMany({
              where: {
                OR: [
                  ...(companyCodes.length > 0 ? [{ code: { in: companyCodes } }] : []),
                  ...(companyUuids.length > 0 ? [{ id: { in: companyUuids } }] : []),
                ],
              },
              select: {
                id: true,
                name: true,
                contacts: {
                  where: { status: "active" },
                  select: { id: true, emails: true },
                },
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      contactUuids.length > 0 || contactPrefixes.length > 0
        ? prisma.contact
            .findMany({
              where: {
                OR: [
                  ...(contactUuids.length > 0 ? [{ id: { in: contactUuids } }] : []),
                  ...contactPrefixes.map((prefix) => ({
                    id: { startsWith: prefix },
                  })),
                ],
              },
              select: { id: true, emails: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const allContacts = [
      ...rosterContacts,
      ...relatedCompanies.flatMap((c) => c.contacts),
    ];
    const contactIds = [...new Set(allContacts.map((c) => c.id))];
    const addresses = [
      ...new Set(allContacts.flatMap((c) => contactEmailsFromJson(c.emails))),
    ];

    if (contactIds.length > 0) {
      orClauses.push({ projectId: null, contactId: { in: contactIds } });
    }
    if (addresses.length > 0) {
      orClauses.push({ projectId: null, senderEmail: { in: addresses } });
      orClauses.push({
        projectId: null,
        recipientEmails: { hasSome: addresses },
      });
    }

    // Match internal (@standard.bio) & unlinked external correspondence by project/site keywords
    const keywords = extractDistinctiveMailKeywords(
      [project.name, ...relatedCompanies.map((c) => c.name)],
      project.mailKeywords,
    );
    for (const kw of keywords) {
      orClauses.push({
        projectId: null,
        subject: { contains: kw, mode: "insensitive" },
      });
      orClauses.push({
        projectId: null,
        bodyPreview: { contains: kw, mode: "insensitive" },
      });
    }
  }

  const initialMessages = await prisma.emailMessageRecord.findMany({
    where: {
      isDeletedInSource: false,
      OR: orClauses,
    },
    include: emailMessageInclude,
    orderBy: [{ conversationId: "asc" }, { sentAt: "asc" }],
  });

  // Expand to full conversation threads so internal forwards and replies on matched threads are never lost.
  const allConvIds = [
    ...new Set(initialMessages.map((m) => m.conversationId).filter(Boolean)),
  ];
  const initialIds = new Set(initialMessages.map((m) => m.id));
  const threadSiblings =
    allConvIds.length > 0
      ? await prisma.emailMessageRecord
          .findMany({
            where: {
              isDeletedInSource: false,
              conversationId: { in: allConvIds },
              id: { notIn: [...initialIds] },
            },
            include: emailMessageInclude,
          })
          .catch(() => [])
      : [];

  const combined = [...initialMessages, ...threadSiblings].sort(
    (a, b) =>
      a.conversationId.localeCompare(b.conversationId) ||
      a.sentAt.getTime() - b.sentAt.getTime(),
  );

  // Backfill projectId on unlinked messages that matched this project so future queries and /mail see the link.
  if (project) {
    const unlinkedIds = combined
      .filter((m) => !m.projectId)
      .map((m) => m.id);
    if (unlinkedIds.length > 0) {
      await prisma.emailMessageRecord
        .updateMany({
          where: { id: { in: unlinkedIds }, projectId: null },
          data: { projectId: project.id, projectName: project.name },
        })
        .catch(() => undefined);
      for (const msg of combined) {
        if (!msg.projectId) {
          msg.projectId = project.id;
          msg.projectName = project.name;
        }
      }
    }
  }

  return combined.map(toEmailDto);
}

/**
 * Load EmailMessageRecord rows for a contact (person lens).
 * Matches by contactId and by known email addresses (when attribution left contact null).
 */
export async function readEmailsForContact(
  contactKey: string,
): Promise<EmailMessageIntelligenceDto[]> {
  const prisma = getPrisma();
  const contact = await findPrismaContactByIdOrEmail(contactKey);
  if (!contact) return [];

  const addresses = contactEmailsFromJson(contact.emails);
  const addressSet = new Set(
    addresses.map((addr) => addr.trim().toLowerCase()).filter(Boolean),
  );
  const messages = await prisma.emailMessageRecord.findMany({
    where: {
      OR: [
        { contactId: contact.id },
        ...(addresses.length > 0
          ? [
              { senderEmail: { in: addresses } },
              { recipientEmails: { hasSome: addresses } },
            ]
          : []),
      ],
    },
    include: emailMessageInclude,
    orderBy: [{ sentAt: "desc" }],
    take: 80,
  });

  // Only list correspondence where the associated contact is actually a participant
  // (sender or recipient), preventing unrelated project/opportunity mail from leaking.
  const verified =
    addressSet.size > 0
      ? messages.filter((msg) => {
          const sender = msg.senderEmail?.trim().toLowerCase() ?? "";
          if (sender && addressSet.has(sender)) return true;
          return (msg.recipientEmails ?? []).some((rec) =>
            addressSet.has(rec?.trim().toLowerCase() ?? ""),
          );
        })
      : messages;

  // Return chronological within conversation for thread grouping.
  return [...verified]
    .sort((a, b) => {
      const conv = a.conversationId.localeCompare(b.conversationId);
      if (conv !== 0) return conv;
      return a.sentAt.getTime() - b.sentAt.getTime();
    })
    .map(toEmailDto);
}

/**
 * Load EmailMessageRecord rows for a company (people-linked mail).
 * EmailMessageRecord has no companyId — match Prisma contact UUIDs and known addresses.
 * Only correspondence to/from this company (its contacts or company email addresses) is listed;
 * project/opportunity mail with other companies is never mixed into Company 360.
 */
export async function readEmailsForCompany(
  companyKey: string,
): Promise<EmailMessageIntelligenceDto[]> {
  const cleanId = companyKey.trim();
  if (!cleanId) return [];

  const prisma = getPrisma();
  const company = await prisma.company.findFirst({
    where: {
      OR: [
        { id: cleanId },
        { code: cleanId },
        { code: cleanId.toUpperCase() },
      ],
    },
    select: {
      id: true,
      code: true,
      emails: true,
      contacts: {
        where: { status: { in: ["active", "archived"] } },
        select: { id: true, emails: true },
      },
    },
  });
  if (!company) return [];

  const contactIds = company.contacts.map((row) => row.id);
  const contactWithoutEmailIds = new Set(
    company.contacts
      .filter((row) => contactEmailsFromJson(row.emails).length === 0)
      .map((row) => row.id),
  );
  const addresses = [
    ...new Set([
      ...contactEmailsFromJson(company.emails),
      ...company.contacts.flatMap((row) => contactEmailsFromJson(row.emails)),
    ]),
  ];
  const addressSet = new Set(
    addresses.map((addr) => addr.trim().toLowerCase()).filter(Boolean),
  );
  const orClauses: Prisma.EmailMessageRecordWhereInput[] = [];
  if (contactIds.length > 0) {
    orClauses.push({ contactId: { in: contactIds } });
  }
  if (addresses.length > 0) {
    orClauses.push({ senderEmail: { in: addresses } });
    orClauses.push({ recipientEmails: { hasSome: addresses } });
  }

  if (orClauses.length === 0) return [];

  const messages = await prisma.emailMessageRecord.findMany({
    where: {
      isDeletedInSource: false,
      OR: orClauses,
    },
    include: emailMessageInclude,
    orderBy: [{ sentAt: "desc" }],
    take: 80,
  });

  // Strictly verify that the message is to/from a known address of this company or its contacts
  // (or linked to a company contact that has no email address on file).
  const verified = messages.filter((msg) => {
    const sender = msg.senderEmail?.trim().toLowerCase() ?? "";
    if (sender && addressSet.has(sender)) return true;
    if (
      (msg.recipientEmails ?? []).some((rec) =>
        addressSet.has(rec?.trim().toLowerCase() ?? ""),
      )
    ) {
      return true;
    }
    return Boolean(msg.contactId && contactWithoutEmailIds.has(msg.contactId));
  });

  return [...verified]
    .sort((a, b) => {
      const conv = a.conversationId.localeCompare(b.conversationId);
      if (conv !== 0) return conv;
      return a.sentAt.getTime() - b.sentAt.getTime();
    })
    .map(toEmailDto);
}

/**
 * Soft-tombstone when Outlook reports the message removed.
 */
export async function markEmailDeletedInSource(
  externalMessageId: string,
  deletedAt: Date = new Date(),
  options?: { integrationId?: string | null },
): Promise<void> {
  const prisma = getPrisma();
  await prisma.emailMessageRecord.updateMany({
    where: {
      externalMessageId,
      ...(options?.integrationId
        ? { integrationId: options.integrationId }
        : {}),
    },
    data: {
      isDeletedInSource: true,
      deletedAtInSource: deletedAt,
    },
  });
}

/**
 * Permanently remove a SmartCRM email record (user sovereignty / accidental sync).
 * Also records ingest exclusions so Graph delta does not re-create private mail.
 */
export async function purgeEmailFromSmartCrm(
  opportunityKey: string,
  emailId: string,
): Promise<boolean> {
  const prisma = getPrisma();
  const opportunityId = await resolveOpportunityId(opportunityKey);
  if (!opportunityId) return false;

  const existing = await prisma.emailMessageRecord.findFirst({
    where: { id: emailId, opportunityId },
    select: {
      id: true,
      externalMessageId: true,
      conversationId: true,
    },
  });
  if (!existing) return false;

  await recordEmailIngestExclusions([
    {
      externalMessageId: existing.externalMessageId,
      conversationId: existing.conversationId,
    },
  ]);
  await prisma.emailMessageRecord.delete({ where: { id: existing.id } });
  return true;
}

/** Purge one synced message from a project lens (same sovereignty rules as opportunity). */
export async function purgeEmailFromProject(
  projectId: string,
  emailId: string,
): Promise<boolean> {
  const prisma = getPrisma();
  const id = projectId.trim();
  if (!id) return false;

  const existing = await prisma.emailMessageRecord.findFirst({
    where: { id: emailId, projectId: id },
    select: {
      id: true,
      externalMessageId: true,
      conversationId: true,
    },
  });
  if (!existing) return false;

  await recordEmailIngestExclusions([
    {
      externalMessageId: existing.externalMessageId,
      conversationId: existing.conversationId,
    },
  ]);
  await prisma.emailMessageRecord.delete({ where: { id: existing.id } });
  return true;
}

/**
 * Purge a whole conversation for a contact (private / irrelevant sync).
 * Removes every matching EmailMessageRecord and blocks re-ingest.
 */
export async function purgeConversationForContact(
  contactKey: string,
  conversationId: string,
  options?: { userId?: string; allowUnscoped?: boolean },
): Promise<{ purged: number }> {
  const prisma = getPrisma();
  const contact = await findPrismaContactByIdOrEmail(contactKey);
  if (!contact || !conversationId.trim()) return { purged: 0 };

  const addresses = contactEmailsFromJson(contact.emails);
  const scopedUserId = options?.allowUnscoped ? undefined : options?.userId?.trim();
  const messages = await prisma.emailMessageRecord.findMany({
    where: {
      conversationId,
      ...(scopedUserId ? { userId: scopedUserId } : {}),
      OR: [
        { contactId: contact.id },
        ...(addresses.length > 0
          ? [
              { senderEmail: { in: addresses } },
              { recipientEmails: { hasSome: addresses } },
            ]
          : []),
      ],
    },
    select: {
      id: true,
      externalMessageId: true,
      conversationId: true,
    },
  });

  if (messages.length === 0) return { purged: 0 };

  await recordEmailIngestExclusions(
    messages.map((message) => ({
      externalMessageId: message.externalMessageId,
      conversationId: message.conversationId,
    })),
  );

  await prisma.emailMessageRecord.deleteMany({
    where: { id: { in: messages.map((message) => message.id) } },
  });

  return { purged: messages.length };
}

/**
 * Purge a whole conversation by id, for mail that has no contact on it.
 * Removes every EmailMessageRecord in the thread and blocks re-ingest. Outlook is unchanged.
 * Non-admin callers must pass `userId` — unscoped purges are rejected.
 */
export async function purgeConversation(
  conversationId: string,
  options?: { userId?: string; allowUnscoped?: boolean },
): Promise<{ purged: number }> {
  const threadId = conversationId.trim();
  if (!threadId) return { purged: 0 };
  const prisma = getPrisma();
  const scopedUserId = options?.allowUnscoped ? undefined : options?.userId?.trim();
  if (!scopedUserId && !options?.allowUnscoped) {
    throw new Error("Email purge requires a verified userId scope");
  }
  const messages = await prisma.emailMessageRecord.findMany({
    where: {
      conversationId: threadId,
      ...(scopedUserId ? { userId: scopedUserId } : {}),
    },
    select: { id: true, externalMessageId: true, conversationId: true },
  });
  if (messages.length === 0) return { purged: 0 };

  await recordEmailIngestExclusions(
    messages.map((message) => ({
      externalMessageId: message.externalMessageId,
      conversationId: message.conversationId,
    })),
  );
  await prisma.emailMessageRecord.deleteMany({
    where: { id: { in: messages.map((message) => message.id) } },
  });
  return { purged: messages.length };
}

/**
 * Link the contact's company onto a project's related organizations when missing.
 * Buy-from → supplier; collaborate → partner; sell-to → customer; else other.
 * Reality First: only links an existing company id already on the contact.
 */
async function ensureContactCompanyOnProject(
  prismaCompanyId: string,
  projectId: string,
): Promise<void> {
  const { readProjectById, updateProject } = await import("@/lib/project-db");
  const {
    createOrganizationId,
    getProjectRelatedOrganizations,
  } = await import("@/lib/project-relationship-utils");
  const { getCompanyRelationshipPosture } = await import(
    "@/lib/company-classification"
  );
  const { loadMappedPrismaCompany } = await import("@/lib/company-registry");

  const project = await readProjectById(projectId);
  if (!project) return;

  let company;
  try {
    company = await loadMappedPrismaCompany(prismaCompanyId);
  } catch {
    return;
  }

  const publicCompanyId = company.CompanyID;
  const existing = getProjectRelatedOrganizations(project);
  const alreadyLinked = existing.some(
    (org) =>
      org.companyId === publicCompanyId ||
      org.companyId === prismaCompanyId ||
      org.companyId === company.code,
  );
  if (alreadyLinked) return;

  const posture = getCompanyRelationshipPosture(company);
  const organizationType =
    posture === "buy_from"
      ? "supplier"
      : posture === "collaborate"
        ? "partner"
        : posture === "sell_to"
          ? "customer"
          : "other";

  await updateProject(projectId, {
    relatedOrganizations: [
      ...existing,
      {
        id: createOrganizationId(),
        companyId: publicCompanyId,
        organizationType,
        label:
          organizationType === "supplier"
            ? "Supplier"
            : organizationType === "partner"
              ? "Partner"
              : undefined,
        isPrimary: false,
      },
    ],
  });
}

/**
 * Set or clear opportunity / project links for every message in a contact conversation.
 * When the conversation is not yet synced, optionally seed from the open Outlook item.
 */
export type ConversationLinksResult = {
  updated: number;
  opportunityId: string | null | undefined;
  opportunityName: string | null;
  opportunityCode: string | null;
  projectId: string | null | undefined;
  projectName: string | null;
  seeded?: boolean;
};

type ConversationLinksInput = {
  opportunityId?: string | null;
  projectId?: string | null;
};

export async function setConversationLinksForContact(
  contactKey: string,
  conversationId: string,
  links: ConversationLinksInput,
  options?: {
    userId?: string;
    seedMessage?: {
      externalMessageId: string;
      subject?: string;
      senderEmail?: string;
      recipientEmails?: string[];
      sentAt?: string;
      bodyPreview?: string;
      webLink?: string;
      isOutbound?: boolean;
    };
  },
): Promise<ConversationLinksResult> {
  const contact = await findPrismaContactByIdOrEmail(contactKey);
  if (!contact) {
    return {
      updated: 0,
      opportunityId: links.opportunityId,
      opportunityName: null,
      opportunityCode: null,
      projectId: links.projectId,
      projectName: null,
    };
  }
  return applyConversationLinks(contact, conversationId, links, options);
}

/**
 * Set or clear opportunity / project links for a conversation that has no contact
 * (or when the caller does not know one). Same side effects as the contact path,
 * except the contact's company is not added to the project.
 */
export async function setConversationLinks(
  conversationId: string,
  links: ConversationLinksInput,
): Promise<ConversationLinksResult> {
  return applyConversationLinks(null, conversationId, links);
}

async function applyConversationLinks(
  contact: NonNullable<Awaited<ReturnType<typeof findPrismaContactByIdOrEmail>>> | null,
  conversationId: string,
  links: ConversationLinksInput,
  options?: {
    userId?: string;
    seedMessage?: {
      externalMessageId: string;
      subject?: string;
      senderEmail?: string;
      recipientEmails?: string[];
      sentAt?: string;
      bodyPreview?: string;
      webLink?: string;
      isOutbound?: boolean;
    };
  },
): Promise<ConversationLinksResult> {
  const prisma = getPrisma();
  if (!conversationId.trim()) {
    return {
      updated: 0,
      opportunityId: links.opportunityId,
      opportunityName: null,
      opportunityCode: null,
      projectId: links.projectId,
      projectName: null,
    };
  }

  const data: {
    opportunityId?: string | null;
    projectId?: string | null;
    projectName?: string | null;
  } = {};

  let opportunityName: string | null = null;
  let opportunityCode: string | null = null;
  if (links.opportunityId !== undefined) {
    if (links.opportunityId) {
      const opportunity = await prisma.opportunity.findUnique({
        where: { id: links.opportunityId },
        select: { id: true, name: true, code: true },
      });
      if (!opportunity) {
        return {
          updated: 0,
          opportunityId: links.opportunityId,
          opportunityName: null,
          opportunityCode: null,
          projectId: links.projectId,
          projectName: null,
        };
      }
      opportunityName = opportunity.name;
      opportunityCode = opportunity.code;
      data.opportunityId = opportunity.id;
    } else {
      data.opportunityId = null;
    }
  }

  let projectName: string | null = null;
  if (links.projectId !== undefined) {
    if (links.projectId) {
      const { readProjectById } = await import("@/lib/project-db");
      const project = await readProjectById(links.projectId);
      if (!project) {
        return {
          updated: 0,
          opportunityId: links.opportunityId,
          opportunityName,
          opportunityCode,
          projectId: links.projectId,
          projectName: null,
        };
      }
      projectName = project.name;
      data.projectId = project.id;
      data.projectName = project.name;

      // Project → Opportunity mapping for attachment filing.
      // Attachment sync currently stores SmartDocs under the Opportunity folder.
      // When the user selects a Project without explicitly selecting the Opportunity,
      // links.opportunityId is often null — so we derive opportunityId from project.
      if (!data.opportunityId && project.linkedDealId) {
        const opportunity = await prisma.opportunity.findUnique({
          where: { id: project.linkedDealId },
          select: { id: true, name: true, code: true },
        });
        if (opportunity) {
          opportunityName = opportunity.name;
          opportunityCode = opportunity.code;
          data.opportunityId = opportunity.id;
        }
      }
    } else {
      data.projectId = null;
      data.projectName = null;
    }
  }

  if (Object.keys(data).length === 0) {
    return {
      updated: 0,
      opportunityId: links.opportunityId,
      opportunityName,
      opportunityCode,
      projectId: links.projectId,
      projectName,
    };
  }

  const addresses = contact ? contactEmailsFromJson(contact.emails) : [];
  let seeded = false;

  // Ensure the open Outlook item is stored in SmartCRM before applying links across the thread.
  if (
    contact &&
    options?.seedMessage?.externalMessageId?.trim()
  ) {
    seeded = await upsertSeededOutlookMessage(
      contact,
      conversationId,
      options.seedMessage,
      {
        opportunityId: data.opportunityId ?? null,
        projectId: data.projectId ?? null,
        projectName: data.projectName ?? null,
      },
    );
  }

  // Authorize: contact must appear on at least one message in this conversation.
  // Without a contact, the conversation just has to exist.
  const participates = await prisma.emailMessageRecord.findFirst({
    where: contact
      ? {
          conversationId,
          OR: [
            { contactId: contact.id },
            ...(addresses.length > 0
              ? [
                  { senderEmail: { in: addresses } },
                  { recipientEmails: { hasSome: addresses } },
                ]
              : []),
          ],
        }
      : { conversationId },
    select: { id: true },
  });
  if (!participates) {
    return {
      updated: 0,
      opportunityId: data.opportunityId ?? links.opportunityId,
      opportunityName,
      opportunityCode,
      projectId: data.projectId ?? links.projectId,
      projectName,
      seeded,
    };
  }

  // Apply links to the whole conversation so sync inheritance and other
  // participants stay consistent (clearing "Not linked" must stick).
  const result = await prisma.emailMessageRecord.updateMany({
    where: { conversationId },
    data,
  });

  // When mail is tagged to a project, ensure the contact's company is a related
  // organization (supplier for buy-from). User confirmed the project link.
  if (data.projectId && contact?.companyId) {
    await ensureContactCompanyOnProject(contact.companyId, data.projectId).catch(
      (error) => {
        console.warn(
          "[email-intelligence] Could not link company to project organizations:",
          error instanceof Error ? error.message : error,
        );
      },
    );
  }

  // Resolve final link state for intentional Outlook category (user action only).
  const sample = await prisma.emailMessageRecord.findFirst({
    where: { conversationId },
    select: {
      opportunityId: true,
      projectId: true,
      projectName: true,
      opportunity: { select: { name: true } },
    },
  });
  const finalOpportunityName = sample?.opportunity?.name ?? opportunityName;
  const finalProjectName = sample?.projectName ?? projectName;
  const finalOpportunityId =
    sample?.opportunityId ?? data.opportunityId ?? links.opportunityId ?? null;
  const finalProjectId = sample?.projectId ?? data.projectId ?? links.projectId ?? null;
  const {
    buildOpportunityCategoryName,
    buildProjectCategoryName,
    applySmartCrmCategories,
    stripSmartCrmCategories,
    getActiveM365AccessToken,
    toIntentionalCategoryLabel,
  } = await import("@/lib/m365-client");

  let outlookCategoryName: string | null = null;
  if (sample?.opportunityId && finalOpportunityName) {
    outlookCategoryName = buildOpportunityCategoryName(finalOpportunityName);
  } else if (sample?.projectId && finalProjectName) {
    outlookCategoryName = buildProjectCategoryName(finalProjectName);
  }

  const storedCategoryName = outlookCategoryName
    ? toIntentionalCategoryLabel(outlookCategoryName)
    : null;

  await prisma.emailMessageRecord.updateMany({
    where: { conversationId },
    data: { m365CategoryName: storedCategoryName },
  });

  // Push intentional tag (or strip) to Outlook for every message we can reach (strictly scoped to caller's userId).
  const graphMessages = await prisma.emailMessageRecord.findMany({
    where: { conversationId },
    select: { externalMessageId: true },
  });
  const token = options?.userId?.trim()
    ? await getActiveM365AccessToken(options.userId.trim())
    : null;
  if (token) {
    for (const message of graphMessages) {
      try {
        if (outlookCategoryName && finalOpportunityName) {
          await applySmartCrmCategories(token.accessToken, message.externalMessageId, {
            opportunityName: finalOpportunityName,
          });
        } else if (outlookCategoryName && finalProjectName) {
          await applySmartCrmCategories(token.accessToken, message.externalMessageId, {
            projectName: finalProjectName,
          });
        } else {
          await stripSmartCrmCategories(token.accessToken, message.externalMessageId);
        }
      } catch (error) {
        console.warn(
          "[email-intelligence] Outlook category sync failed:",
          error instanceof Error ? error.message : error,
        );
      }
    }
  }

  return {
    updated: result.count,
    opportunityId: finalOpportunityId,
    opportunityName: finalOpportunityName,
    opportunityCode,
    projectId: finalProjectId,
    projectName: finalProjectName,
    seeded,
  };
}

/**
 * Save the open Outlook item onto a contact without requiring an opportunity or project.
 * Category writes are best-effort — CRM capture must succeed even if Outlook tagging fails.
 */
export async function captureOutlookMessageForContact(
  contactKey: string,
  conversationId: string,
  seed: OutlookMessageSeedInput,
  options?: { userId?: string },
): Promise<{ captured: boolean; seeded: boolean }> {
  const prisma = getPrisma();
  const contact = await findPrismaContactByIdOrEmail(contactKey);
  if (!contact || !conversationId.trim() || !seed.externalMessageId?.trim()) {
    return { captured: false, seeded: false };
  }

  const { toIntentionalCategoryLabel, SMARTCRM_MASTER_CATEGORY } = await import(
    "@/lib/m365-client"
  );
  const storedCategoryName = toIntentionalCategoryLabel(SMARTCRM_MASTER_CATEGORY);

  const seeded = await upsertSeededOutlookMessage(contact, conversationId, seed, {
    m365CategoryName: storedCategoryName,
  });

  const stored = await prisma.emailMessageRecord.findFirst({
    where: {
      OR: [
        { externalMessageId: { in: messageIdVariants(seed.externalMessageId) } },
        { conversationId, contactId: contact.id },
      ],
    },
    select: { id: true, externalMessageId: true },
  });
  if (!stored) {
    return { captured: false, seeded };
  }

  try {
    const scopedUserId = options?.userId?.trim();
    if (scopedUserId) {
      const { applySmartCrmCategories, getActiveM365AccessToken } = await import(
        "@/lib/m365-client"
      );
      const token = await getActiveM365AccessToken(scopedUserId);
      if (token) {
        await applySmartCrmCategories(token.accessToken, stored.externalMessageId);
      }
    }
  } catch (error) {
    console.warn(
      "[email-intelligence] Relationship Outlook category sync failed:",
      error instanceof Error ? error.message : error,
    );
  }

  return { captured: true, seeded };
}

/** @deprecated Prefer setConversationLinksForContact */
export async function setConversationOpportunityForContact(
  contactKey: string,
  conversationId: string,
  opportunityId: string | null,
): Promise<{ updated: number; opportunityName: string | null; opportunityCode: string | null }> {
  const result = await setConversationLinksForContact(contactKey, conversationId, {
    opportunityId,
  });
  return {
    updated: result.updated,
    opportunityName: result.opportunityName,
    opportunityCode: result.opportunityCode,
  };
}

async function recordEmailIngestExclusions(
  rows: Array<{ externalMessageId: string; conversationId: string }>,
): Promise<void> {
  const prisma = getPrisma();
  for (const row of rows) {
    if (row.externalMessageId) {
      await prisma.emailIngestExclusion.upsert({
        where: { externalMessageId: row.externalMessageId },
        create: {
          externalMessageId: row.externalMessageId,
          conversationId: row.conversationId,
          reason: "user_purge",
        },
        update: {
          conversationId: row.conversationId,
          reason: "user_purge",
        },
      });
    }
  }

  const conversationIds = [
    ...new Set(rows.map((row) => row.conversationId).filter(Boolean)),
  ];
  for (const conversationId of conversationIds) {
    const existing = await prisma.emailIngestExclusion.findFirst({
      where: { conversationId, externalMessageId: null },
      select: { id: true },
    });
    if (!existing) {
      await prisma.emailIngestExclusion.create({
        data: {
          conversationId,
          externalMessageId: null,
          reason: "user_purge",
        },
      });
    }
  }
}

/** True when the user previously purged this message or conversation. */
export async function isEmailIngestExcluded(input: {
  externalMessageId?: string | null;
  conversationId?: string | null;
}): Promise<boolean> {
  const prisma = getPrisma();
  const or: Array<{ externalMessageId?: string; conversationId?: string }> = [];
  if (input.externalMessageId) {
    or.push({ externalMessageId: input.externalMessageId });
  }
  if (input.conversationId) {
    or.push({ conversationId: input.conversationId });
  }
  if (or.length === 0) return false;

  const hit = await prisma.emailIngestExclusion.findFirst({
    where: { OR: or },
    select: { id: true },
  });
  return Boolean(hit);
}

/** Attach every synced message in a conversation to an opportunity. User-confirmed. */
export async function linkConversationToOpportunity(
  conversationId: string,
  opportunityId: string,
): Promise<{ updated: number; opportunityName: string } | null> {
  const threadId = conversationId.trim();
  const dealId = opportunityId.trim();
  if (!threadId || !dealId) return null;

  const prisma = getPrisma();
  const opportunity = await prisma.opportunity.findUnique({
    where: { id: dealId },
    select: { id: true, name: true },
  });
  if (!opportunity) return null;

  const result = await prisma.emailMessageRecord.updateMany({
    where: { conversationId: threadId },
    data: { opportunityId: opportunity.id },
  });
  if (result.count === 0) return null;
  return { updated: result.count, opportunityName: opportunity.name };
}

export type { IngestedSmartDoc };
export { resolveOpportunityId };
