import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import {
  buildEmailThreadSummary,
  readEmailsForCompany,
} from "@/lib/email-intelligence-data";
import { actorCanAccessResource } from "@/lib/security/rbac";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";

/**
 * Company-lens Outlook mail for Company 360.
 * GET /api/companies/[companyId]/emails
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const { companyId: companyKey } = await params;

  try {
    const { companies } = getServerSharePointServices();
    const company = await companies.getById(companyKey).catch(() => null);
    if (!company) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const emails = await readEmailsForCompany(companyKey);
    const byConversation = new Map<string, typeof emails>();
    for (const email of emails) {
      const list = byConversation.get(email.conversationId) ?? [];
      list.push(email);
      byConversation.set(email.conversationId, list);
    }

    const threads = [...byConversation.entries()]
      .map(([conversationId, messages]) => ({
        conversationId,
        summary: buildEmailThreadSummary(messages),
        messages,
      }))
      .sort((a, b) => {
        const aTime = a.summary?.latestSentAt ?? a.messages.at(-1)?.sentAt ?? "";
        const bTime = b.summary?.latestSentAt ?? b.messages.at(-1)?.sentAt ?? "";
        return new Date(bTime).getTime() - new Date(aTime).getTime();
      });

    return NextResponse.json({
      companyId: companyKey,
      emails,
      threads,
    });
  } catch (error) {
    console.error("[company emails GET]", error);
    return NextResponse.json(
      {
        error: "Failed to load emails",
        detail: error instanceof Error ? error.message : "Unknown error",
        emails: [],
        threads: [],
      },
      { status: 500 },
    );
  }
}
