import "server-only";

import { Prisma } from "@/generated/prisma";
import { getPinnedAzureAdTenantId } from "@/lib/auth-env";
import { getPrisma } from "@/lib/prisma";
import { isInternalEmail } from "@/lib/domain-rules";
import { emailsIncludeAddress } from "@/lib/entity-route-utils";
import {
  extractDistinctiveMailKeywords,
  isEmailIngestExcluded,
  markEmailDeletedInSource,
} from "@/lib/email-intelligence-data";
import {
  applySmartCrmCategories,
  extractSmartCrmDealCategory,
  fetchGraphMe,
  fetchMailDelta,
  fetchMessagesWithSmartCrmMasterCategory,
  fromIntentionalCategoryLabel,
  getAccessTokenForIntegration,
  isIntentionalCategoryLabel,
  isSmartCrmManagedCategory,
  stripSmartCrmCategories,
  toIntentionalCategoryLabel,
  type GraphMailMessage,
} from "@/lib/m365-client";
import {
  gradeEmailSentiment,
  toPrismaSentimentGrade,
} from "@/lib/email-sentiment";
import { notifyInboundMail } from "@/lib/notifications/living-signals";
import { ensureMailInboxSubscription } from "@/lib/m365/mail-inbox-subscription";
import {
  doesSentMessageMatchLoggedDraft,
  SMARTCRM_COMPOSE_ID_PREFIX,
} from "@/lib/mail-creation-helpers";

/** Bound per-folder page fan-out so serverless timeouts do not lose delta progress. */
const MAX_DELTA_PAGES_PER_FOLDER = 10;

export type MailSyncIntegrationResult = {
  integrationId: string;
  status: "ok" | "skipped" | "error";
  upserted: number;
  tombstoned: number;
  pages: number;
  error?: string;
};

export type MailSyncSummary = {
  integrations: number;
  results: MailSyncIntegrationResult[];
};

function normalizeEmail(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function collectRecipientEmails(message: GraphMailMessage): string[] {
  const addresses = [
    ...(message.toRecipients ?? []),
    ...(message.ccRecipients ?? []),
  ]
    .map((row) => normalizeEmail(row.emailAddress?.address))
    .filter(Boolean);
  return [...new Set(addresses)];
}

function extractParticipantEmails(
  message: GraphMailMessage,
  mailboxEmail?: string,
): string[] {
  const sender = normalizeEmail(message.from?.emailAddress?.address);
  const mailbox = normalizeEmail(mailboxEmail);
  const recipients = collectRecipientEmails(message);
  const isOutbound = Boolean(mailbox && sender === mailbox);
  const ordered = isOutbound
    ? [...recipients, sender]
    : [sender, ...recipients];
  const external = ordered.filter(
    (addr) => Boolean(addr && addr !== mailbox && !isInternalEmail(addr)),
  );
  return [...new Set(external)];
}

function parseSentAt(message: GraphMailMessage): Date {
  const raw = message.sentDateTime || message.receivedDateTime;
  if (!raw) return new Date();
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

type ContactMatch = {
  id: string;
  companyId: string | null;
};

type PreloadedContactRow = {
  id: string;
  companyId: string | null;
  emails: unknown;
};

async function loadActiveContactRows(): Promise<PreloadedContactRow[]> {
  const prisma = getPrisma();
  return prisma.contact.findMany({
    where: { status: "active" },
    select: { id: true, companyId: true, emails: true },
  });
}

async function findContactsByEmails(
  emails: string[],
  preloaded?: PreloadedContactRow[],
): Promise<ContactMatch[]> {
  if (emails.length === 0) return [];
  const contacts = preloaded ?? (await loadActiveContactRows());

  const orderedEmails = emails
    .map((email) => email.trim().toLowerCase())
    .filter((email) => Boolean(email && !isInternalEmail(email)));
  if (orderedEmails.length === 0) return [];

  const matchedIds = new Set<string>();
  const matches: ContactMatch[] = [];
  for (const email of orderedEmails) {
    for (const contact of contacts) {
      if (matchedIds.has(contact.id)) continue;
      if (emailsIncludeAddress(contact.emails, email)) {
        matchedIds.add(contact.id);
        matches.push({ id: contact.id, companyId: contact.companyId });
      }
    }
  }
  return matches;
}

type DualDeltaTokenState = {
  inbox: string | null;
  sentitems: string | null;
};

function parseDeltaSyncToken(raw: string | null | undefined): DualDeltaTokenState {
  if (!raw?.trim()) return { inbox: null, sentitems: null };
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        inbox?: unknown;
        sentitems?: unknown;
      };
      return {
        inbox: typeof parsed.inbox === "string" && parsed.inbox.trim() ? parsed.inbox.trim() : null,
        sentitems:
          typeof parsed.sentitems === "string" && parsed.sentitems.trim()
            ? parsed.sentitems.trim()
            : null,
      };
    } catch {
      return { inbox: null, sentitems: null };
    }
  }
  return { inbox: trimmed, sentitems: null };
}

function serializeDeltaSyncToken(state: DualDeltaTokenState): string | null {
  if (!state.inbox && !state.sentitems) return null;
  return JSON.stringify({
    inbox: state.inbox ?? null,
    sentitems: state.sentitems ?? null,
  });
}

type ConversationLinkState = {
  opportunityId: string | null;
  projectId: string | null;
  projectName: string | null;
  opportunityName?: string;
};

/**
 * Inherit links from the latest message in the conversation (including explicit
 * "Not linked" nulls). Never invent a deal from company context.
 */
async function resolveConversationLinks(
  conversationId: string,
): Promise<ConversationLinkState> {
  if (!conversationId) {
    return { opportunityId: null, projectId: null, projectName: null };
  }
  const prisma = getPrisma();
  const latest = await prisma.emailMessageRecord.findFirst({
    where: { conversationId },
    select: {
      opportunityId: true,
      projectId: true,
      projectName: true,
      opportunity: { select: { name: true } },
    },
    orderBy: { sentAt: "desc" },
  });
  if (!latest) {
    return { opportunityId: null, projectId: null, projectName: null };
  }
  return {
    opportunityId: latest.opportunityId,
    projectId: latest.projectId,
    projectName: latest.projectName,
    opportunityName: latest.opportunity?.name,
  };
}

/**
 * Intentional Outlook tags only — set by the user (or inherited onto a reply
 * after the user tagged the thread), never by blind sync attribution.
 */
async function resolveIntentionalCategory(input: {
  conversationId: string;
  recordId?: string;
  existingCategoryName?: string | null;
  outlookCategories?: string[];
  isOutbound: boolean;
}): Promise<{
  apply: boolean;
  opportunityName?: string;
  projectName?: string;
  categoryName?: string;
}> {
  const prisma = getPrisma();

  // Outbound already tagged in Outlook (e.g. draft sent from opportunity/project).
  const outlookDeal = extractSmartCrmDealCategory(input.outlookCategories);
  if (input.isOutbound && outlookDeal) {
    return {
      apply: true,
      categoryName: toIntentionalCategoryLabel(outlookDeal),
    };
  }

  const whereConversation = input.conversationId
    ? {
        conversationId: input.conversationId,
        // Only user-intent markers — never legacy "SmartCRM / …" pollution.
        m365CategoryName: { startsWith: "intent:SmartCRM /" },
        ...(input.recordId ? { id: { not: input.recordId } } : {}),
      }
    : null;

  const taggedSibling = whereConversation
    ? await prisma.emailMessageRecord.findFirst({
        where: whereConversation,
        select: {
          m365CategoryName: true,
          opportunityId: true,
          projectId: true,
          projectName: true,
          opportunity: { select: { name: true } },
        },
        orderBy: { sentAt: "desc" },
      })
    : null;

  const selfTagged = isIntentionalCategoryLabel(input.existingCategoryName)
    ? input.existingCategoryName
    : null;

  if (!taggedSibling && !selfTagged) {
    return { apply: false };
  }

  if (taggedSibling?.opportunity?.name) {
    return {
      apply: true,
      opportunityName: taggedSibling.opportunity.name,
      categoryName: taggedSibling.m365CategoryName ?? undefined,
    };
  }
  if (taggedSibling?.projectName) {
    return {
      apply: true,
      projectName: taggedSibling.projectName,
      categoryName: taggedSibling.m365CategoryName ?? undefined,
    };
  }
  if (selfTagged) {
    const self = input.recordId
      ? await prisma.emailMessageRecord.findUnique({
          where: { id: input.recordId },
          select: {
            opportunity: { select: { name: true } },
            projectName: true,
          },
        })
      : null;
    return {
      apply: true,
      opportunityName: self?.opportunity?.name,
      projectName: self?.projectName ?? undefined,
      categoryName: selfTagged,
    };
  }

  return { apply: false };
}

async function syncOutlookCategoriesForRecord(input: {
  accessToken: string;
  externalMessageId: string;
  recordId: string;
  conversationId: string;
  existingCategoryName: string | null;
  outlookCategories: string[] | undefined;
  isOutbound: boolean;
  linkedOpportunityId: string | null;
  linkedProjectId: string | null;
  opportunityName?: string;
  projectName?: string | null;
}): Promise<void> {
  const prisma = getPrisma();
  const outlookCategories = input.outlookCategories ?? [];
  const hasManaged = outlookCategories.some(isSmartCrmManagedCategory);

  const intentional = await resolveIntentionalCategory({
    conversationId: input.conversationId,
    recordId: input.recordId,
    existingCategoryName: input.existingCategoryName,
    outlookCategories,
    isOutbound: input.isOutbound,
  });

  const canTag =
    intentional.apply &&
    Boolean(input.linkedOpportunityId || input.linkedProjectId || input.isOutbound);

  if (canTag) {
    try {
      const outlookName = await applySmartCrmCategories(
        input.accessToken,
        input.externalMessageId,
        {
          opportunityName:
            intentional.opportunityName ?? input.opportunityName,
          projectName:
            intentional.projectName ?? input.projectName ?? undefined,
          existingCategories: outlookCategories,
        },
      );
      await prisma.emailMessageRecord.update({
        where: { id: input.recordId },
        data: {
          m365CategoryName: toIntentionalCategoryLabel(
            fromIntentionalCategoryLabel(intentional.categoryName) ??
              outlookName,
          ),
        },
      });
    } catch (error) {
      console.warn(
        "[mail-delta-ingest] category apply failed:",
        error instanceof Error ? error.message : error,
      );
    }
    return;
  }

  // No intentional tag — strip SmartCRM pollution from Outlook and clear DB label.
  if (hasManaged || input.existingCategoryName) {
    try {
      if (hasManaged) {
        await stripSmartCrmCategories(
          input.accessToken,
          input.externalMessageId,
          { existingCategories: outlookCategories },
        );
      }
      if (input.existingCategoryName) {
        await prisma.emailMessageRecord.update({
          where: { id: input.recordId },
          data: { m365CategoryName: null },
        });
      }
    } catch (error) {
      console.warn(
        "[mail-delta-ingest] category strip failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }
}

/**
 * Attribute contact + conversation links for *new* messages only.
 * Never guess from "one open deal at company" (that wrongly attached all mail → PL-1001).
 */
async function attributeForNewMessage(input: {
  conversationId: string;
  participantEmails: string[];
  subject?: string | null;
  bodyPreview?: string | null;
  preloadedContacts?: PreloadedContactRow[];
}): Promise<{
  contactId: string | null;
  opportunityId: string | null;
  projectId: string | null;
  projectName: string | null;
  opportunityName?: string;
}> {
  const contacts = await findContactsByEmails(
    input.participantEmails,
    input.preloadedContacts,
  );
  const contactId = contacts[0]?.id ?? null;
  const links = await resolveConversationLinks(input.conversationId);

  let projectId = links.projectId;
  let projectName = links.projectName;
  let opportunityId = links.opportunityId;
  const opportunityName = links.opportunityName;

  // Catch internal (@standard.bio ↔ @standard.bio) and unlinked project correspondence
  // when the subject or body matches a single project's distinctive keywords.
  if (!projectId && (input.subject?.trim() || input.bodyPreview?.trim())) {
    try {
      const { readProjects } = await import("@/lib/project-db");
      const projects = await readProjects();
      const haystack = `${input.subject ?? ""}\n${input.bodyPreview ?? ""}`.toLowerCase();
      const matched = projects.filter((project) => {
        const keywords = extractDistinctiveMailKeywords([project.name], project.mailKeywords);
        return keywords.some((kw) => haystack.includes(kw.toLowerCase()));
      });
      if (matched.length === 1) {
        const target = matched[0]!;
        projectId = target.id;
        projectName = target.name;
        if (!opportunityId && target.linkedDealId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(target.linkedDealId)) {
          opportunityId = target.linkedDealId;
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return {
    contactId,
    opportunityId,
    projectId,
    projectName,
    opportunityName,
  };
}

async function upsertGraphMessage(input: {
  message: GraphMailMessage;
  mailboxEmail: string;
  accessToken: string;
  integrationId: string;
  userId: string | null;
  preloadedContacts?: PreloadedContactRow[];
}): Promise<"upserted" | "skipped"> {
  const externalMessageId = input.message.id?.trim();
  if (!externalMessageId) return "skipped";

  if (input.message["@removed"]) {
    await markEmailDeletedInSource(externalMessageId, new Date(), {
      integrationId: input.integrationId,
    });
    return "upserted";
  }

  const conversationId =
    input.message.conversationId?.trim() || `msg-${externalMessageId}`;
  if (
    await isEmailIngestExcluded({
      externalMessageId,
      conversationId,
    })
  ) {
    return "skipped";
  }

  const senderEmail = normalizeEmail(input.message.from?.emailAddress?.address);
  if (!senderEmail) return "skipped";

  const recipientEmails = collectRecipientEmails(input.message);
  const participantEmails = extractParticipantEmails(
    input.message,
    input.mailboxEmail,
  );
  const mailbox = normalizeEmail(input.mailboxEmail);
  const isOutbound = Boolean(mailbox) && senderEmail === mailbox;

  // Still persist internal-only mail; UI defaults to external filter (FS-009).
  const contacts = await findContactsByEmails(
    participantEmails,
    input.preloadedContacts,
  );
  const contactId = contacts[0]?.id ?? null;

  const prisma = getPrisma();
  const webLink = input.message.webLink?.trim() || null;
  const sentiment = toPrismaSentimentGrade(
    gradeEmailSentiment(
      input.message.subject?.trim() || "(no subject)",
      input.message.bodyPreview,
    ),
  );
  const ownershipData = {
    integrationId: input.integrationId,
    ...(input.userId ? { userId: input.userId } : {}),
  };
  const contentData = {
    conversationId,
    subject: input.message.subject?.trim() || "(no subject)",
    bodyPreview: input.message.bodyPreview?.slice(0, 2000) ?? null,
    ...(webLink ? { webLink } : {}),
    ...(typeof input.message.hasAttachments === "boolean"
      ? { hasAttachments: input.message.hasAttachments }
      : {}),
    senderEmail,
    recipientEmails,
    sentAt: parseSentAt(input.message),
    isOutbound,
    sentiment,
    isDeletedInSource: false,
    deletedAtInSource: null as Date | null,
  };

  let existing = await prisma.emailMessageRecord.findUnique({
    where: { externalMessageId },
    select: {
      id: true,
      integrationId: true,
      opportunityId: true,
      projectId: true,
      projectName: true,
      m365CategoryName: true,
    },
  });

  // Never mutate another mailbox/integration's row on externalMessageId collision.
  if (
    existing?.integrationId &&
    existing.integrationId !== input.integrationId
  ) {
    return "skipped";
  }

  // Reconcile a SmartCRM-logged draft/compose placeholder when Outlook moves it to SentItems
  // (Exchange assigns a new Graph message id on send while keeping conversationId).
  let reconciledDraft = false;
  if (!existing && isOutbound) {
    const candidateDrafts = await prisma.emailMessageRecord
      .findMany({
        where: {
          integrationId: input.integrationId,
          isOutbound: true,
          isDeletedInSource: false,
          OR: [
            {
              conversationId,
              webLink: { contains: "/mail/deeplink/compose/" },
            },
            {
              externalMessageId: { startsWith: SMARTCRM_COMPOSE_ID_PREFIX },
            },
          ],
        },
        select: {
          id: true,
          externalMessageId: true,
          conversationId: true,
          webLink: true,
          subject: true,
          recipientEmails: true,
          sentAt: true,
          opportunityId: true,
          projectId: true,
          projectName: true,
          m365CategoryName: true,
        },
        orderBy: { sentAt: "desc" },
        take: 15,
      })
      .catch(() => []);

    const matchedDraft = candidateDrafts.find((draft) =>
      doesSentMessageMatchLoggedDraft({
        draft,
        sent: {
          conversationId,
          subject: contentData.subject,
          recipientEmails,
          sentAt: contentData.sentAt,
        },
      }),
    );

    if (matchedDraft) {
      existing = {
        id: matchedDraft.id,
        integrationId: input.integrationId,
        opportunityId: matchedDraft.opportunityId,
        projectId: matchedDraft.projectId,
        projectName: matchedDraft.projectName,
        m365CategoryName: matchedDraft.m365CategoryName,
      };
      reconciledDraft = true;
    }
  }

  let recordId: string;
  let linkedOpportunityId: string | null = existing?.opportunityId ?? null;
  let linkedProjectId: string | null = existing?.projectId ?? null;
  let linkedProjectName: string | null = existing?.projectName ?? null;
  let opportunityName: string | undefined;
  let existingCategoryName: string | null = existing?.m365CategoryName ?? null;

  if (existing) {
    // Sync must never re-attach or clear user-managed opportunity/project links.
    await prisma.emailMessageRecord.update({
      where: { id: existing.id },
      data: {
        ...(reconciledDraft ? { externalMessageId } : {}),
        ...ownershipData,
        ...contentData,
        ...(contactId ? { contactId } : {}),
      },
    });
    recordId = existing.id;
    linkedOpportunityId = existing.opportunityId;
    linkedProjectId = existing.projectId;
    linkedProjectName = existing.projectName;
    if (linkedOpportunityId) {
      const opportunity = await prisma.opportunity.findUnique({
        where: { id: linkedOpportunityId },
        select: { name: true },
      });
      opportunityName = opportunity?.name;
    }
  } else {
    const attribution = await attributeForNewMessage({
      conversationId,
      participantEmails,
      subject: contentData.subject,
      bodyPreview: contentData.bodyPreview,
      preloadedContacts: input.preloadedContacts,
    });
    // Inherit intentional Outlook category onto replies in a user-tagged thread.
    const intentional = await resolveIntentionalCategory({
      conversationId,
      outlookCategories: input.message.categories,
      isOutbound,
    });
    const createData = {
      externalMessageId,
      ...ownershipData,
      ...contentData,
      contactId: attribution.contactId ?? contactId,
      opportunityId: attribution.opportunityId,
      projectId: attribution.projectId,
      projectName: attribution.projectName,
      // Only persist category label when the thread was intentionally tagged.
      m365CategoryName: intentional.apply
        ? intentional.categoryName ?? null
        : null,
      sentiment,
    };

    let created: {
      id: string;
      contactId: string | null;
      opportunityId: string | null;
      projectId: string | null;
      projectName: string | null;
    };
    let createdFresh = true;
    try {
      created = await prisma.emailMessageRecord.create({
        data: createData,
        select: {
          id: true,
          contactId: true,
          opportunityId: true,
          projectId: true,
          projectName: true,
        },
      });
    } catch (error) {
      if (
        !(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )
      ) {
        throw error;
      }
      // Concurrent cron/webhook tick already inserted this Graph message id.
      const raced = await prisma.emailMessageRecord.findUnique({
        where: { externalMessageId },
        select: {
          id: true,
          integrationId: true,
          opportunityId: true,
          projectId: true,
          projectName: true,
          m365CategoryName: true,
          contactId: true,
        },
      });
      if (
        !raced ||
        (raced.integrationId && raced.integrationId !== input.integrationId)
      ) {
        return "skipped";
      }
      await prisma.emailMessageRecord.update({
        where: { id: raced.id },
        data: {
          ...ownershipData,
          ...contentData,
          ...(contactId ? { contactId } : {}),
        },
      });
      created = raced;
      createdFresh = false;
      existingCategoryName = raced.m365CategoryName;
    }

    recordId = created.id;
    linkedOpportunityId = created.opportunityId ?? attribution.opportunityId;
    linkedProjectId = created.projectId ?? attribution.projectId;
    linkedProjectName = created.projectName ?? attribution.projectName;
    opportunityName = attribution.opportunityName;
    if (existingCategoryName == null) {
      existingCategoryName = intentional.apply
        ? intentional.categoryName ?? null
        : null;
    }

    if (!isOutbound && createdFresh) {
      void notifyInboundMail({
        recordId: created.id,
        subject: contentData.subject,
        senderEmail,
        mailboxEmail: mailbox,
        contactId: created.contactId,
        opportunityId: created.opportunityId,
        projectId: created.projectId,
        projectName: created.projectName,
        tagged: Boolean(existingCategoryName),
      }).catch((error) => {
        console.warn(
          "[mail-delta-ingest] notify failed:",
          error instanceof Error ? error.message : error,
        );
      });
    }
  }

  await syncOutlookCategoriesForRecord({
    accessToken: input.accessToken,
    externalMessageId,
    recordId,
    conversationId,
    existingCategoryName,
    outlookCategories: input.message.categories,
    isOutbound,
    linkedOpportunityId,
    linkedProjectId,
    opportunityName,
    projectName: linkedProjectName,
  });

  return "upserted";
}

/**
 * Sync one connected mailbox via Graph inbox delta.
 */
export async function syncMailDeltaForIntegration(
  integrationId: string,
): Promise<MailSyncIntegrationResult> {
  const prisma = getPrisma();
  const integration = await prisma.externalIntegration.findUnique({
    where: { id: integrationId },
    select: {
      id: true,
      userId: true,
      status: true,
      provider: true,
      deltaSyncToken: true,
    },
  });

  if (
    !integration ||
    integration.provider !== "m365_graph" ||
    integration.status !== "active"
  ) {
    return {
      integrationId,
      status: "skipped",
      upserted: 0,
      tombstoned: 0,
      pages: 0,
      error: "Integration not active",
    };
  }

  const accessToken = await getAccessTokenForIntegration(integrationId);
  if (!accessToken) {
    return {
      integrationId,
      status: "skipped",
      upserted: 0,
      tombstoned: 0,
      pages: 0,
      error: "No usable access token",
    };
  }

  try {
    const me = await fetchGraphMe(accessToken);
    const mailboxEmail =
      normalizeEmail(me.mail) || normalizeEmail(me.userPrincipalName);
    const preloadedContacts = await loadActiveContactRows();

    const tokenState = parseDeltaSyncToken(integration.deltaSyncToken);
    let pages = 0;
    let upserted = 0;
    let tombstoned = 0;

    const checkpointDeltaToken = async (state: DualDeltaTokenState) => {
      const serializedToken = serializeDeltaSyncToken(state);
      await prisma.externalIntegration.update({
        where: { id: integrationId },
        data: {
          ...(serializedToken ? { deltaSyncToken: serializedToken } : {}),
          lastSyncedAt: new Date(),
          status: "active",
        },
      });
    };

    const syncFolderStream = async (
      folder: "inbox" | "sentitems",
      initialCursor: string | null,
    ): Promise<string | null> => {
      let cursor: string | null | undefined = initialCursor;
      let safety = 0;
      let latestDeltaLink = initialCursor;

      while (safety < MAX_DELTA_PAGES_PER_FOLDER) {
        safety += 1;
        pages += 1;
        const page = await fetchMailDelta(accessToken, cursor, folder);

        for (const message of page.value) {
          if (message["@removed"]) {
            if (message.id) {
              await markEmailDeletedInSource(message.id, new Date(), {
                integrationId,
              });
              tombstoned += 1;
            }
            continue;
          }
          const result = await upsertGraphMessage({
            message,
            mailboxEmail,
            accessToken,
            integrationId,
            userId: integration.userId,
            preloadedContacts,
          });
          if (result === "upserted") upserted += 1;
        }

        if (page.nextLink) {
          latestDeltaLink = page.nextLink;
          tokenState[folder] = page.nextLink;
          await checkpointDeltaToken(tokenState);
          cursor = page.nextLink;
          continue;
        }

        if (page.deltaLink) {
          latestDeltaLink = page.deltaLink;
          tokenState[folder] = page.deltaLink;
          await checkpointDeltaToken(tokenState);
        }
        break;
      }

      return latestDeltaLink;
    };

    tokenState.inbox = await syncFolderStream("inbox", tokenState.inbox);
    try {
      tokenState.sentitems = await syncFolderStream(
        "sentitems",
        tokenState.sentitems,
      );
    } catch (sentError) {
      console.warn(
        "[mail-delta-ingest] sentitems delta sync skipped:",
        sentError instanceof Error ? sentError.message : sentError,
      );
    }

    await checkpointDeltaToken(tokenState);

    try {
      await ensureMailInboxSubscription(integrationId, accessToken);
    } catch (error) {
      console.warn(
        "[mail-delta-ingest] inbox subscription skipped:",
        error instanceof Error ? error.message : error,
      );
    }

    const scrubbed = await scrubUnintentionalOutlookCategories(
      accessToken,
      integrationId,
    );
    if (scrubbed > 0) {
      console.info(
        `[mail-delta-ingest] scrubbed ${scrubbed} unintentional Outlook categories`,
      );
    }

    return {
      integrationId,
      status: "ok",
      upserted,
      tombstoned,
      pages,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Mail sync failed";
    console.error("[mail-delta-ingest]", integrationId, message);
    return {
      integrationId,
      status: "error",
      upserted: 0,
      tombstoned: 0,
      pages: 0,
      error: message,
    };
  }
}

/**
 * Remove SmartCRM Outlook categories that were never intentionally set
 * (legacy sync painted "SmartCRM" / "SmartCRM / VEAS…" on unrelated mail).
 * Scoped strictly to the owning integration — never a global cross-tenant scrub.
 */
async function scrubUnintentionalOutlookCategories(
  accessToken: string,
  integrationId: string,
): Promise<number> {
  const prisma = getPrisma();

  // Drop legacy DB labels that lack the intent: marker — this mailbox only.
  await prisma.emailMessageRecord.updateMany({
    where: {
      integrationId,
      m365CategoryName: { not: null },
      NOT: { m365CategoryName: { startsWith: "intent:" } },
    },
    data: { m365CategoryName: null },
  });

  let scrubbed = 0;
  try {
    const polluted = await fetchMessagesWithSmartCrmMasterCategory(
      accessToken,
      25,
    );
    for (const message of polluted) {
      const record = await prisma.emailMessageRecord.findFirst({
        where: {
          externalMessageId: message.id,
          integrationId,
        },
        select: { m365CategoryName: true },
      });
      if (isIntentionalCategoryLabel(record?.m365CategoryName)) {
        continue;
      }
      try {
        // Token is mailbox-scoped; stripping Graph categories only affects this user.
        const changed = await stripSmartCrmCategories(
          accessToken,
          message.id,
          { existingCategories: message.categories },
        );
        if (changed) scrubbed += 1;
      } catch (error) {
        console.warn(
          "[mail-delta-ingest] pollution scrub failed:",
          error instanceof Error ? error.message : error,
        );
      }
    }
  } catch (error) {
    console.warn(
      "[mail-delta-ingest] pollution query failed:",
      error instanceof Error ? error.message : error,
    );
  }
  return scrubbed;
}

/** Sync all active M365 Graph integrations (cron), scoped to the pinned Entra tenant. */
export async function syncAllConnectedMailboxes(): Promise<MailSyncSummary> {
  const prisma = getPrisma();
  const pinnedTenantId = getPinnedAzureAdTenantId();
  const integrations = await prisma.externalIntegration.findMany({
    where: {
      provider: "m365_graph",
      status: "active",
      ...(pinnedTenantId ? { tenantId: pinnedTenantId } : {}),
    },
    select: { id: true },
    orderBy: { updatedAt: "desc" },
  });

  const results: MailSyncIntegrationResult[] = [];
  for (const integration of integrations) {
    results.push(await syncMailDeltaForIntegration(integration.id));
  }

  return { integrations: integrations.length, results };
}
