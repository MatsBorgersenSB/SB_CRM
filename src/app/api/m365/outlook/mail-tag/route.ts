import { NextResponse } from "next/server";
import {
  captureOutlookMessageForContact,
  setConversationLinksForContact,
} from "@/lib/email-intelligence-data";
import {
  getCompanyRelationshipPosture,
  isOpportunityEligibleCompany,
} from "@/lib/company-classification";
import { resolveM365PaneCompany } from "@/lib/m365/pane-context";
import { getPrisma } from "@/lib/prisma";
import { readProjects } from "@/lib/project-db";
import { findPrismaCompanyByRouteKey } from "@/lib/resolve-company-route";
import { findPrismaContactByIdOrEmail } from "@/lib/resolve-contact-route";
import { prismaLiveCompanyWhere, prismaLiveOpportunityWhere } from "@/lib/demo-seed-markers";
import { readOutlookMessagesFromGraph } from "@/lib/m365/outlook-selected-message-graph";
import { toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import { resolveActorM365AccessToken } from "@/lib/m365-client";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";

type LinkOption = {
  id: string;
  label: string;
  name: string;
  code?: string | null;
  companyId?: string | null;
};

/**
 * Outlook add-in helpers for intentional opportunity/project mail tagging.
 * GET  ?email=&conversationId?  → contact + link options (+ current links)
 * PATCH { contactId, conversationId, message?, opportunityId?, projectId? }
 * Omit opportunity/project to capture relationship mail onto the contact.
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
  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const email = searchParams.get("email")?.trim().toLowerCase() || "";
  const contactIdParam = searchParams.get("contactId")?.trim() || "";
  const conversationId = searchParams.get("conversationId")?.trim() || "";

  if (!email && !contactIdParam) {
    return NextResponse.json(
      { error: "email or contactId is required" },
      { status: 400 },
    );
  }

  try {
    const resolved = await resolveM365PaneCompany({
      email: email || undefined,
      contactId: contactIdParam || undefined,
    });
    if (!resolved?.contact) {
      return NextResponse.json(
        { error: "No matching contact for this email", email },
        { status: 404 },
      );
    }

    const contactId = resolved.contact.ContactID;
    const companyId = resolved.company.CompanyID;
    const prisma = getPrisma();
    const prismaCompany = await findPrismaCompanyByRouteKey(companyId).catch(() => null);
    const prismaCompanyId =
      prismaCompany?.id ??
      (/^[0-9a-f-]{36}$/i.test(companyId) ? companyId : null);

    const companyScoped = prismaCompanyId
      ? await prisma.opportunity.findMany({
          where: {
            status: "open",
            companyId: prismaCompanyId,
            AND: prismaLiveOpportunityWhere.AND,
          },
          select: {
            id: true,
            name: true,
            code: true,
            companyId: true,
            company: { select: { name: true } },
          },
          orderBy: { updatedAt: "desc" },
          take: 30,
        })
      : [];
    const companyRows = await prisma.company.findMany({
      where: prismaLiveCompanyWhere,
      select: { id: true, name: true, code: true },
      orderBy: { updatedAt: "desc" },
      take: 20,
    });
    const dedupCompanyIds = new Set<string>();
    const companyOptions: LinkOption[] = [];
    const pushCompany = (row: { id: string; name: string; code: string | null }) => {
      if (dedupCompanyIds.has(row.id)) return;
      dedupCompanyIds.add(row.id);
      companyOptions.push({
        id: row.id,
        name: row.name,
        code: row.code,
        label: row.code ? `${row.code} · ${row.name}` : row.name,
      });
    };
    if (prismaCompanyId) {
      const current = companyRows.find((row) => row.id === prismaCompanyId);
      if (current) pushCompany(current);
    }
    for (const row of companyRows) pushCompany(row);
    const broader = await prisma.opportunity.findMany({
      where: {
        status: "open",
        AND: prismaLiveOpportunityWhere.AND,
        ...(companyScoped.length > 0
          ? { id: { notIn: companyScoped.map((row) => row.id) } }
          : {}),
      },
      select: {
        id: true,
        name: true,
        code: true,
        companyId: true,
        company: { select: { name: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 80,
    });
    const opportunityRows = [...companyScoped, ...broader];

    const projects = await readProjects();
    const { getProjectRelatedOrganizations } = await import(
      "@/lib/project-relationship-utils"
    );
    const companyKeys = new Set(
      [companyId, prismaCompany?.code, prismaCompany?.id].filter(
        (value): value is string => Boolean(value?.trim()),
      ),
    );
    const projectOptions: LinkOption[] = projects
      .slice()
      .sort((a, b) => {
        const aOrgs = getProjectRelatedOrganizations(a);
        const bOrgs = getProjectRelatedOrganizations(b);
        const aLinked =
          companyKeys.has(a.linkedCompanyId ?? "") ||
          aOrgs.some((org) => companyKeys.has(org.companyId))
            ? 0
            : 1;
        const bLinked =
          companyKeys.has(b.linkedCompanyId ?? "") ||
          bOrgs.some((org) => companyKeys.has(org.companyId))
            ? 0
            : 1;
        if (aLinked !== bLinked) return aLinked - bLinked;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 80)
      .map((project) => {
        const orgs = getProjectRelatedOrganizations(project);
        const matchesCompany =
          companyKeys.has(project.linkedCompanyId ?? "") ||
          orgs.some((org) => companyKeys.has(org.companyId));
        return {
          id: project.id,
          label: project.linkedCompanyId
            ? `${project.name} · ${project.linkedCompanyId}`
            : project.name,
          name: project.name,
          companyId: matchesCompany ? prismaCompanyId : project.linkedCompanyId ?? null,
        };
      });

    let currentOpportunityId: string | null = null;
    let currentProjectId: string | null = null;
    let savedMails: Array<{
      externalMessageId: string;
      subject: string;
      isOutbound: boolean;
      sentAt: string;
      senderEmail: string;
    }> = [];
    const activeM365 = await resolveActorM365AccessToken({
      userId: actor.userId,
      azureOid: actor.azureOid,
    });
    const needsMicrosoftConsent = !activeM365;
    if (conversationId) {
      const rows = await prisma.emailMessageRecord.findMany({
        where: { conversationId, isDeletedInSource: false },
        orderBy: { sentAt: "asc" },
        take: 12,
        select: {
          externalMessageId: true,
          subject: true,
          isOutbound: true,
          sentAt: true,
          senderEmail: true,
          opportunityId: true,
          projectId: true,
        },
      });
      const sample = rows[rows.length - 1];
      currentOpportunityId = sample?.opportunityId ?? null;
      currentProjectId = sample?.projectId ?? null;
      savedMails = rows.map((row) => ({
        externalMessageId: row.externalMessageId,
        subject: row.subject,
        isOutbound: row.isOutbound,
        sentAt: row.sentAt.toISOString(),
        senderEmail: row.senderEmail,
      }));
    }

    return NextResponse.json({
      contactId,
      companyId,
      selectedCompanyId: prismaCompanyId,
      companyName: resolved.company.Title,
      contactName: resolved.contact.Title,
      conversationId: conversationId || null,
      currentOpportunityId,
      currentProjectId,
      savedMails,
      needsMicrosoftConsent,
      relationshipPosture: getCompanyRelationshipPosture(resolved.company),
      opportunityEligible: isOpportunityEligibleCompany(resolved.company),
      companyOptions,
      opportunityOptions: opportunityRows.map(
        (row): LinkOption => {
          const base = row.code ? `${row.code} · ${row.name}` : row.name;
          const companySuffix =
            row.company?.name && row.companyId !== prismaCompanyId
              ? ` · ${row.company.name}`
              : "";
          return {
            id: row.id,
            label: `${base}${companySuffix}`,
            code: row.code,
            name: row.name,
            companyId: row.companyId,
          };
        },
      ),
      projectOptions,
    });
  } catch (error) {
    console.error("[m365 outlook mail-tag GET]", error);
    return NextResponse.json(
      {
        error: "Failed to load mail tag options",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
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
  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      contactId?: string;
      conversationId?: string;
      opportunityId?: string | null;
      projectId?: string | null;
      message?: {
        externalMessageId?: string;
        subject?: string;
        senderEmail?: string;
        recipientEmails?: string[];
        sentAt?: string;
        bodyPreview?: string;
        webLink?: string;
        isOutbound?: boolean;
      };
    };

    const contactId = body.contactId?.trim();
    const conversationId = body.conversationId?.trim();
    if (!contactId || !conversationId) {
      return NextResponse.json(
        { error: "contactId and conversationId are required" },
        { status: 400 },
      );
    }

    const seedExternalId = toGraphRestMessageId(body.message?.externalMessageId);
    const seedMessage = seedExternalId
      ? {
          externalMessageId: seedExternalId,
          subject: body.message?.subject,
          senderEmail: body.message?.senderEmail,
          recipientEmails: body.message?.recipientEmails,
          sentAt: body.message?.sentAt,
          bodyPreview: body.message?.bodyPreview,
          webLink: body.message?.webLink,
          isOutbound: body.message?.isOutbound === true,
        }
      : undefined;

    const hasLinkIntent =
      body.opportunityId !== undefined || body.projectId !== undefined;

    if (!hasLinkIntent) {
      if (!seedMessage) {
        return NextResponse.json(
          { error: "Open the mail in Outlook and try Mark in Outlook again." },
          { status: 400 },
        );
      }
      const captured = await captureOutlookMessageForContact(
        contactId,
        conversationId,
        seedMessage,
        { userId: actor.userId },
      );
      if (!captured.captured) {
        return NextResponse.json(
          {
            error:
              "Could not save this mail for the matched contact. Confirm the sender is linked, then try again.",
          },
          { status: 404 },
        );
      }
      return NextResponse.json({
        ok: true,
        capture: true,
        conversationId,
        ...captured,
      });
    }

    const opportunityId =
      body.opportunityId === undefined
        ? undefined
        : typeof body.opportunityId === "string" && body.opportunityId.trim()
          ? body.opportunityId.trim()
          : null;
    const projectId =
      body.projectId === undefined
        ? undefined
        : typeof body.projectId === "string" && body.projectId.trim()
          ? body.projectId.trim()
          : null;

    const result = await setConversationLinksForContact(
      contactId,
      conversationId,
      {
        opportunityId,
        projectId,
      },
      { userId: actor.userId, ...(seedMessage ? { seedMessage } : {}) },
    );

    if (result.updated === 0) {
      return NextResponse.json(
        {
          error: seedExternalId
            ? "Could not tag this thread for the matched contact. Confirm the sender is linked to the contact, then try again."
            : "No matching emails to update yet. Open the mail in Outlook and try Tag this thread again.",
        },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: true, ...result, conversationId });
  } catch (error) {
    console.error("[m365 outlook mail-tag PATCH]", error);
    return NextResponse.json(
      {
        error: "Failed to tag mail",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}

/**
 * Save several Outlook messages onto one contact in one action.
 * POST { contactId, opportunityId?, projectId?, messages: [{ conversationId, message }] }
 */
export async function POST(request: Request) {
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
  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      contactId?: string;
      opportunityId?: string | null;
      projectId?: string | null;
      messages?: Array<{
        conversationId?: string;
        message?: {
          externalMessageId?: string;
          alternateItemId?: string;
          internetMessageId?: string;
          subject?: string;
          senderEmail?: string;
          recipientEmails?: string[];
          sentAt?: string;
          bodyPreview?: string;
          webLink?: string;
          isOutbound?: boolean;
        };
      }>;
    };

    const contactId = body.contactId?.trim();
    const messages = Array.isArray(body.messages) ? body.messages.slice(0, 50) : [];
    if (!contactId || messages.length === 0) {
      return NextResponse.json(
        { error: "contactId and messages are required" },
        { status: 400 },
      );
    }

    const incomplete = messages.filter(
      (row) => !row.conversationId?.trim() || !row.message?.senderEmail?.trim(),
    );
    const hydrated =
      incomplete.length > 0
        ? await readOutlookMessagesFromGraph(
            incomplete.map((row) => ({
              itemId: row.message?.externalMessageId,
              alternateItemId: row.message?.alternateItemId,
              internetMessageId: row.message?.internetMessageId,
            })),
            actor.userId,
          )
        : [];
    const hydratedByRequest = new Map(
      hydrated.map((row) => [row.requestItemId, row] as const),
    );

    const opportunityId =
      body.opportunityId === undefined
        ? undefined
        : typeof body.opportunityId === "string" && body.opportunityId.trim()
          ? body.opportunityId.trim()
          : null;
    const projectId =
      body.projectId === undefined
        ? undefined
        : typeof body.projectId === "string" && body.projectId.trim()
          ? body.projectId.trim()
          : null;

    let saved = 0;
    let failed = 0;

    for (const row of messages) {
      const requestId = row.message?.externalMessageId?.trim() || "";
      const graph =
        hydratedByRequest.get(requestId) ||
        (row.message?.alternateItemId
          ? hydratedByRequest.get(row.message.alternateItemId.trim())
          : undefined);
      const conversationId = row.conversationId?.trim() || graph?.conversationId || "";
      const externalMessageId = toGraphRestMessageId(graph?.externalMessageId || requestId);
      if (!conversationId || !externalMessageId) {
        failed += 1;
        continue;
      }
      const seedMessage = {
        externalMessageId,
        subject: row.message?.subject || graph?.subject,
        senderEmail: row.message?.senderEmail?.trim() || graph?.senderEmail,
        recipientEmails: row.message?.recipientEmails?.length
          ? row.message.recipientEmails
          : graph?.recipientEmails,
        sentAt: row.message?.sentAt || graph?.sentAt,
        bodyPreview: row.message?.bodyPreview || graph?.bodyPreview,
        webLink: row.message?.webLink || graph?.webLink,
        isOutbound: row.message?.senderEmail?.trim()
          ? row.message.isOutbound === true
          : graph?.isOutbound === true,
      };

      // Resolve the contact for each message when bulk-selecting across different senders.
      const senderNorm = seedMessage.senderEmail?.trim().toLowerCase() || "";
      const recipientNorms = (seedMessage.recipientEmails ?? [])
        .map((addr) => addr.trim().toLowerCase())
        .filter(Boolean);
      const orderedCandidates = seedMessage.isOutbound
        ? [...recipientNorms, senderNorm]
        : [senderNorm, ...recipientNorms];
      const candidateAddresses = orderedCandidates.filter((addr): addr is string =>
        Boolean(addr && addr.includes("@") && !addr.endsWith("@standard.bio")),
      );

      let targetContactId: string | null = null;
      for (const candidateEmail of candidateAddresses) {
        const matched = await findPrismaContactByIdOrEmail(candidateEmail).catch(() => null);
        if (matched?.id) {
          targetContactId = matched.id;
          break;
        }
      }
      if (!targetContactId && candidateAddresses.length === 0) {
        targetContactId = contactId;
      }
      if (!targetContactId) {
        failed += 1;
        continue;
      }

      if (opportunityId !== undefined || projectId !== undefined) {
        const result = await setConversationLinksForContact(
          targetContactId,
          conversationId,
          {
            ...(opportunityId !== undefined ? { opportunityId } : {}),
            ...(projectId !== undefined ? { projectId } : {}),
          },
          { userId: actor.userId, seedMessage },
        );
        if (result.updated > 0) saved += 1;
        else failed += 1;
        continue;
      }

      const captured = await captureOutlookMessageForContact(
        targetContactId,
        conversationId,
        seedMessage,
        { userId: actor.userId },
      );
      if (captured.captured) saved += 1;
      else failed += 1;
    }

    return NextResponse.json({
      ok: saved > 0,
      saved,
      failed,
      total: messages.length,
    });
  } catch (error) {
    console.error("[m365 outlook mail-tag POST]", error);
    return NextResponse.json(
      {
        error: "Failed to save mail",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
