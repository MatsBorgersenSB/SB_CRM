import "server-only";

import crypto from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { resolveOpportunityId } from "@/lib/email-intelligence-data";
import { gradeEmailSentiment, toPrismaSentimentGrade } from "@/lib/email-sentiment";
import {
  buildOpportunityCategoryName,
  buildProjectCategoryName,
  toIntentionalCategoryLabel,
} from "@/lib/m365-client";
import { toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import { readProjectById, readProjects } from "@/lib/project-db";
import { findPrismaCompanyByRouteKey } from "@/lib/resolve-company-route";
import { findPrismaContactByIdOrEmail } from "@/lib/resolve-contact-route";
import {
  htmlToPlainTextPreview,
  parseEmailAddressList,
  selectPrimaryContactId,
  SMARTCRM_COMPOSE_ID_PREFIX,
} from "@/lib/mail-creation-helpers";

export type LinkedContactSummary = {
  id: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
};

export type LinkedCompanySummary = {
  id: string;
  code: string | null;
  name: string;
};

export type ResolvedMailAssociations = {
  opportunityId: string | null;
  opportunityName: string | null;
  opportunityCode: string | null;
  projectId: string | null;
  projectName: string | null;
  primaryContactId: string | null;
  contacts: LinkedContactSummary[];
  companies: LinkedCompanySummary[];
  toEmails: string[];
  ccEmails: string[];
  recipientEmails: string[];
};

function emailsFromJson(emails: unknown): string[] {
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

function formatContactName(contact: {
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  emails: unknown;
}): string {
  const full = contact.fullName?.trim();
  if (full) return full;
  const combined = [contact.firstName, contact.lastName]
    .filter((v): v is string => Boolean(v?.trim()))
    .join(" ")
    .trim();
  if (combined) return combined;
  return emailsFromJson(contact.emails)[0] ?? "Contact";
}

/**
 * Deterministically resolve the associated Opportunity, Project, Contact(s), and Company(ies)
 * for a mail created from SmartCRM.
 *
 * Reality First: never invents contacts or companies; only links existing CRM records
 * from explicit context, Opportunity ↔ Project links, conversation history, and recipient addresses.
 */
export async function resolveCreatedMailAssociations(input: {
  toEmail?: string | null;
  toEmails?: readonly (string | null | undefined)[] | null;
  ccEmail?: string | null;
  ccEmails?: readonly (string | null | undefined)[] | null;
  opportunityId?: string | null;
  projectId?: string | null;
  companyId?: string | null;
  contactId?: string | null;
  conversationId?: string | null;
}): Promise<ResolvedMailAssociations> {
  const prisma = getPrisma();
  const parsed = parseEmailAddressList(input);

  let opportunityId: string | null = null;
  let opportunityName: string | null = null;
  let opportunityCode: string | null = null;
  let projectId: string | null = null;
  let projectName: string | null = null;

  // 1. Resolve explicit Opportunity
  const rawOppId = input.opportunityId?.trim() || null;
  if (rawOppId) {
    const resolvedOppId = await resolveOpportunityId(rawOppId).catch(() => null);
    if (resolvedOppId) {
      const opp = await prisma.opportunity
        .findUnique({
          where: { id: resolvedOppId },
          select: { id: true, name: true, code: true },
        })
        .catch(() => null);
      if (opp) {
        opportunityId = opp.id;
        opportunityName = opp.name;
        opportunityCode = opp.code;
      }
    }
  }

  // 2. Resolve explicit Project (+ derive linked Opportunity via linkedDealId if not set)
  const rawProjectId = input.projectId?.trim() || null;
  if (rawProjectId) {
    const project = await readProjectById(rawProjectId).catch(() => null);
    if (project) {
      projectId = project.id;
      projectName = project.name;
      if (!opportunityId && project.linkedDealId?.trim()) {
        const linkedOppId = await resolveOpportunityId(
          project.linkedDealId.trim(),
        ).catch(() => null);
        if (linkedOppId) {
          const opp = await prisma.opportunity
            .findUnique({
              where: { id: linkedOppId },
              select: { id: true, name: true, code: true },
            })
            .catch(() => null);
          if (opp) {
            opportunityId = opp.id;
            opportunityName = opp.name;
            opportunityCode = opp.code;
          }
        }
      }
    }
  }

  // 3. Inherit Opportunity/Project from existing conversation if replying to a linked thread
  const existingConvId = input.conversationId?.trim() || null;
  if (existingConvId && (!opportunityId || !projectId)) {
    const prior = await prisma.emailMessageRecord
      .findFirst({
        where: {
          conversationId: existingConvId,
          isDeletedInSource: false,
          OR: [
            { opportunityId: { not: null } },
            { projectId: { not: null } },
          ],
        },
        select: {
          opportunityId: true,
          projectId: true,
          projectName: true,
          opportunity: { select: { id: true, name: true, code: true } },
        },
        orderBy: { sentAt: "desc" },
      })
      .catch(() => null);

    if (prior) {
      if (!opportunityId && prior.opportunityId) {
        opportunityId = prior.opportunityId;
        opportunityName = prior.opportunity?.name ?? null;
        opportunityCode = prior.opportunity?.code ?? null;
      }
      if (!projectId && prior.projectId) {
        projectId = prior.projectId;
        projectName = prior.projectName ?? null;
      }
    }
  }

  // 4. Reverse-link: if Opportunity is set but Project isn't, check for a uniquely linked Project
  if (opportunityId && !projectId) {
    try {
      const projects = await readProjects();
      const oppCodeUpper = opportunityCode?.trim().toUpperCase() ?? null;
      const linkedProjects = projects.filter((proj) => {
        const linked = proj.linkedDealId?.trim();
        if (!linked) return false;
        const upper = linked.toUpperCase();
        return (
          linked === opportunityId ||
          (oppCodeUpper !== null && upper === oppCodeUpper)
        );
      });
      if (linkedProjects.length === 1) {
        projectId = linkedProjects[0]!.id;
        projectName = linkedProjects[0]!.name;
      }
    } catch {
      // Non-fatal fallback
    }
  }

  // 5. Resolve explicit Contact (if provided) and ALL Contacts matching recipientEmails
  const recipientSet = new Set(parsed.allRecipientEmails);
  const explicitContact = input.contactId?.trim()
    ? await findPrismaContactByIdOrEmail(input.contactId.trim()).catch(() => null)
    : null;

  const candidateContacts =
    recipientSet.size > 0 || explicitContact
      ? await prisma.contact
          .findMany({
            where: { status: { in: ["active", "archived"] } },
            select: {
              id: true,
              fullName: true,
              firstName: true,
              lastName: true,
              emails: true,
              companyId: true,
              company: { select: { id: true, code: true, name: true } },
            },
          })
          .catch(() => [])
      : [];

  const matchedContactMap = new Map<
    string,
    {
      id: string;
      name: string;
      emails: string[];
      companyId: string | null;
      companyCode: string | null;
      companyName: string | null;
    }
  >();

  for (const row of candidateContacts) {
    const rowEmails = emailsFromJson(row.emails);
    const isExplicit = Boolean(explicitContact && row.id === explicitContact.id);
    const matchesRecipient = rowEmails.some((addr) => recipientSet.has(addr));
    if (!isExplicit && !matchesRecipient) continue;

    matchedContactMap.set(row.id, {
      id: row.id,
      name: formatContactName(row),
      emails: rowEmails,
      companyId: row.companyId,
      companyCode: row.company?.code ?? null,
      companyName: row.company?.name ?? null,
    });
  }

  // Preserve recipient order when ranking contacts so primaryContactId aligns with To order.
  const orderedContacts = [...matchedContactMap.values()].sort((a, b) => {
    const aIdx = parsed.allRecipientEmails.findIndex((addr) =>
      a.emails.includes(addr),
    );
    const bIdx = parsed.allRecipientEmails.findIndex((addr) =>
      b.emails.includes(addr),
    );
    const aRank = aIdx === -1 ? Number.MAX_SAFE_INTEGER : aIdx;
    const bRank = bIdx === -1 ? Number.MAX_SAFE_INTEGER : bIdx;
    return aRank - bRank;
  });

  const primaryContactId = selectPrimaryContactId(
    orderedContacts.map((c) => ({
      id: c.id,
      emails: c.emails,
      companyId: c.companyId,
    })),
    explicitContact?.id ?? null,
  );

  // 6. Resolve ALL associated Companies (from matched contacts, company emails, and explicit companyId)
  const companyMap = new Map<string, LinkedCompanySummary>();
  for (const contact of orderedContacts) {
    if (contact.companyId && contact.companyName) {
      companyMap.set(contact.companyId, {
        id: contact.companyId,
        code: contact.companyCode,
        name: contact.companyName,
      });
    }
  }

  if (recipientSet.size > 0) {
    const companiesWithEmails = await prisma.company
      .findMany({
        where: { status: { in: ["active", "archived"] } },
        select: { id: true, code: true, name: true, emails: true },
      })
      .catch(() => []);
    for (const co of companiesWithEmails) {
      const coEmails = emailsFromJson(co.emails);
      if (coEmails.some((addr) => recipientSet.has(addr))) {
        companyMap.set(co.id, { id: co.id, code: co.code, name: co.name });
      }
    }
  }

  if (input.companyId?.trim()) {
    const explicitCompany = await findPrismaCompanyByRouteKey(
      input.companyId.trim(),
    ).catch(() => null);
    if (explicitCompany && !companyMap.has(explicitCompany.id)) {
      const fullCo = await prisma.company
        .findUnique({
          where: { id: explicitCompany.id },
          select: { id: true, code: true, name: true },
        })
        .catch(() => null);
      if (fullCo) {
        companyMap.set(fullCo.id, {
          id: fullCo.id,
          code: fullCo.code,
          name: fullCo.name,
        });
      }
    }
  }

  return {
    opportunityId,
    opportunityName,
    opportunityCode,
    projectId,
    projectName,
    primaryContactId,
    contacts: orderedContacts.map((c) => ({
      id: c.id,
      name: c.name,
      companyId: c.companyId,
      companyName: c.companyName,
    })),
    companies: [...companyMap.values()],
    toEmails: parsed.toEmails,
    ccEmails: parsed.ccEmails,
    recipientEmails: parsed.allRecipientEmails,
  };
}

export type LoggedCreatedMailResult = {
  emailMessageId: string;
  externalMessageId: string;
  conversationId: string;
  associations: ResolvedMailAssociations;
};

/**
 * Persist a SmartCRM-created mail immediately into `EmailMessageRecord` so it appears on
 * the associated Opportunity/Project, Company(ies), and Contact(s) without waiting for Outlook sync.
 */
export async function logCreatedMailRecord(input: {
  externalMessageId?: string | null;
  conversationId?: string | null;
  senderEmail?: string | null;
  subject: string;
  bodyHtml?: string | null;
  bodyPreview?: string | null;
  webLink?: string | null;
  sentAt?: Date | string | null;
  associations: ResolvedMailAssociations;
}): Promise<LoggedCreatedMailResult> {
  const prisma = getPrisma();
  const { associations } = input;

  const fallbackId = `${SMARTCRM_COMPOSE_ID_PREFIX}${crypto.randomUUID()}`;
  const externalMessageId = input.externalMessageId?.trim()
    ? toGraphRestMessageId(input.externalMessageId.trim())
    : fallbackId;
  const conversationId = input.conversationId?.trim() || fallbackId;

  const subject = input.subject?.trim() || "(no subject)";
  const bodyPreview =
    (input.bodyPreview?.trim() || htmlToPlainTextPreview(input.bodyHtml))
      .slice(0, 2000) || null;

  const senderEmail =
    input.senderEmail?.trim().toLowerCase() || "smartcrm@standard.bio";
  const recipientEmails = associations.recipientEmails;

  const rawSentAt = input.sentAt ? new Date(input.sentAt) : new Date();
  const sentAt = Number.isNaN(rawSentAt.getTime()) ? new Date() : rawSentAt;

  const sentiment = toPrismaSentimentGrade(
    gradeEmailSentiment(subject, bodyPreview),
  );

  const webLink =
    input.webLink?.trim() && /^https?:\/\//i.test(input.webLink.trim())
      ? input.webLink.trim()
      : null;

  const m365CategoryName = associations.opportunityName
    ? toIntentionalCategoryLabel(
        buildOpportunityCategoryName(associations.opportunityName),
      )
    : associations.projectName
      ? toIntentionalCategoryLabel(
          buildProjectCategoryName(associations.projectName),
        )
      : null;

  const record = await prisma.emailMessageRecord.upsert({
    where: { externalMessageId },
    create: {
      externalMessageId,
      conversationId,
      opportunityId: associations.opportunityId,
      projectId: associations.projectId,
      projectName: associations.projectName,
      contactId: associations.primaryContactId,
      subject,
      bodyPreview,
      webLink,
      senderEmail,
      recipientEmails,
      sentAt,
      sentiment,
      isOutbound: true,
      m365CategoryName,
      isDeletedInSource: false,
      deletedAtInSource: null,
    },
    update: {
      conversationId,
      ...(associations.opportunityId
        ? { opportunityId: associations.opportunityId }
        : {}),
      ...(associations.projectId
        ? {
            projectId: associations.projectId,
            projectName: associations.projectName,
          }
        : {}),
      ...(associations.primaryContactId
        ? { contactId: associations.primaryContactId }
        : {}),
      subject,
      ...(bodyPreview ? { bodyPreview } : {}),
      ...(webLink ? { webLink } : {}),
      senderEmail,
      recipientEmails,
      sentAt,
      sentiment,
      isOutbound: true,
      ...(m365CategoryName ? { m365CategoryName } : {}),
      isDeletedInSource: false,
      deletedAtInSource: null,
    },
    select: {
      id: true,
      externalMessageId: true,
      conversationId: true,
    },
  });

  return {
    emailMessageId: record.id,
    externalMessageId: record.externalMessageId,
    conversationId: record.conversationId,
    associations,
  };
}
