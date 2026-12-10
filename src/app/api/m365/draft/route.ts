import { NextResponse } from "next/server";
import {
  assertM365IntegrationOwnership,
  createM365DraftEmail,
  generateOutlookDeepLink,
  getAccessTokenForIntegration,
  getActiveM365AccessToken,
  outlookDraftComposeHref,
} from "@/lib/m365-client";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";
import { htmlToPlainTextPreview } from "@/lib/mail-creation-helpers";
import {
  logCreatedMailRecord,
  resolveCreatedMailAssociations,
} from "@/lib/mail-creation-log";

/**
 * POST /api/m365/draft
 * Body: {
 *   toEmail?, toEmails?, ccEmail?, ccEmails?,
 *   subject, bodyHtml?,
 *   opportunityId?, projectId?, companyId?, contactId?, conversationId?,
 *   integrationId?
 * }
 *
 * Active M365 integration → Graph draft + webLink
 * Otherwise → Outlook compose deepLink fallback
 *
 * Always automatically logs and stores the created mail in SmartCRM (`EmailMessageRecord`)
 * linked to the associated opportunity/project, company(ies), and contact(s).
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
    const body = (await request.json()) as {
      toEmail?: string;
      toEmails?: string[];
      ccEmail?: string;
      ccEmails?: string[];
      subject?: string;
      bodyHtml?: string;
      opportunityId?: string;
      projectId?: string;
      companyId?: string;
      contactId?: string;
      conversationId?: string;
      integrationId?: string;
    };

    const associations = await resolveCreatedMailAssociations({
      toEmail: body.toEmail,
      toEmails: body.toEmails,
      ccEmail: body.ccEmail,
      ccEmails: body.ccEmails,
      opportunityId: body.opportunityId,
      projectId: body.projectId,
      companyId: body.companyId,
      contactId: body.contactId,
      conversationId: body.conversationId,
    });

    const subject = body.subject?.trim() || "";
    const bodyHtml = body.bodyHtml?.trim() || "<p></p>";

    if (associations.toEmails.length === 0 || !subject) {
      return NextResponse.json(
        { error: "At least one valid recipient email and a subject are required" },
        { status: 400 },
      );
    }

    const sessionSenderEmail = actor.email || null;

    let integrationId = body.integrationId?.trim() || null;
    if (integrationId) {
      const ownership = await assertM365IntegrationOwnership(integrationId, actor.userId);
      if (!ownership.ok) {
        return NextResponse.json(
          { error: ownership.error },
          { status: ownership.status },
        );
      }
      const token = await getAccessTokenForIntegration(integrationId, {
        expectedUserId: actor.userId,
      });
      if (!token) integrationId = null;
    } else {
      const active = await getActiveM365AccessToken(actor.userId).catch(() => null);
      integrationId = active?.integrationId ?? null;
    }

    const toHeader = associations.toEmails.join(",");

    if (integrationId) {
      const draft = await createM365DraftEmail({
        integrationId,
        userId: actor.userId,
        toEmail: toHeader,
        toEmails: associations.toEmails,
        ccEmails: associations.ccEmails,
        subject,
        bodyHtml,
        opportunityName: associations.opportunityName,
        projectName: associations.projectName,
      });

      const composeHref = outlookDraftComposeHref(draft.draftId);

      const logged = await logCreatedMailRecord({
        externalMessageId: draft.draftId,
        conversationId: draft.conversationId ?? body.conversationId ?? null,
        senderEmail: draft.senderEmail ?? sessionSenderEmail,
        subject,
        bodyHtml,
        bodyPreview: draft.bodyPreview,
        webLink: composeHref,
        sentAt: draft.createdAt ?? new Date(),
        associations,
      }).catch((logError) => {
        console.error("[m365 draft POST] mail log failed:", logError);
        return null;
      });

      return NextResponse.json({
        success: true,
        mode: "graph_draft",
        draftId: draft.draftId,
        // Always open compose — never Graph read webLink (pencil tax).
        webLink: composeHref,
        deepLink: composeHref,
        opportunityId: associations.opportunityId,
        projectId: associations.projectId,
        loggedEmailId: logged?.emailMessageId ?? null,
        conversationId: logged?.conversationId ?? draft.conversationId ?? null,
        linked: {
          opportunityId: associations.opportunityId,
          opportunityName: associations.opportunityName,
          projectId: associations.projectId,
          projectName: associations.projectName,
          contactId: associations.primaryContactId,
          contacts: associations.contacts,
          companies: associations.companies,
        },
      });
    }

    const deepLink = generateOutlookDeepLink({
      toEmail: toHeader,
      ccEmails: associations.ccEmails,
      subject,
      body: htmlToPlainTextPreview(bodyHtml),
    });

    const logged = await logCreatedMailRecord({
      conversationId: body.conversationId ?? null,
      senderEmail: sessionSenderEmail,
      subject,
      bodyHtml,
      webLink: null,
      sentAt: new Date(),
      associations,
    }).catch((logError) => {
      console.error("[m365 draft POST] fallback mail log failed:", logError);
      return null;
    });

    return NextResponse.json({
      success: true,
      mode: "deep_link",
      deepLink,
      opportunityId: associations.opportunityId,
      projectId: associations.projectId,
      loggedEmailId: logged?.emailMessageId ?? null,
      conversationId: logged?.conversationId ?? null,
      linked: {
        opportunityId: associations.opportunityId,
        opportunityName: associations.opportunityName,
        projectId: associations.projectId,
        projectName: associations.projectName,
        contactId: associations.primaryContactId,
        contacts: associations.contacts,
        companies: associations.companies,
      },
    });
  } catch (error) {
    console.error("[m365 draft POST]", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to create Outlook draft",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
