import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { canUploadSmartDocs } from "@/lib/permissions";
import { companyHasType } from "@/lib/company-classification";
import { companyWebsiteHref } from "@/lib/company-identity";
import {
  competitorBriefTitle,
  extractCompetitorBriefClaims,
  findCompetitorDealOverlap,
} from "@/lib/competitor-brief";
import { actorCanAccessResource } from "@/lib/security/rbac";
import { safeFetch } from "@/lib/security/safe-fetch";
import { isPublicHttpUrl } from "@/lib/security/safe-url";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { createSourceFinding } from "@/lib/source-findings";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import { SharePointServiceError } from "@/services/sharepoint/client/errors";

const FETCH_MS = 8000;
const MAX_BYTES = 750_000;

export async function POST(
  request: Request,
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

  const { companyId } = await params;
  if (!canUploadSmartDocs(actor.role) && actor.role !== "admin") {
    return NextResponse.json(
      { error: "You cannot collect competitor knowledge with this role" },
      { status: 403 },
    );
  }

  try {
    const { companies, deals } = getServerSharePointServices();
    const company = await companies.getById(companyId);
    if (!actorCanAccessResource(actor, ownerIdFromPerson(company.AccountOwner))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!companyHasType(company, "Competitor")) {
      return NextResponse.json(
        {
          error:
            "Collect competitor knowledge is only for companies classified as Competitor.",
        },
        { status: 400 },
      );
    }

    let overlap: ReturnType<typeof findCompetitorDealOverlap> = [];
    try {
      const listed = await deals.list({ pageSize: 400 });
      overlap = findCompetitorDealOverlap(listed.items, company);
    } catch (error) {
      console.warn(
        "[competitor-brief] deal overlap skipped:",
        error instanceof Error ? error.message : error,
      );
    }

    const website = company.Domain ? companyWebsiteHref(company.Domain) : "";
    const sourceUrl = isPublicHttpUrl(website) ? website : undefined;
    let html = "";
    let host: string | undefined;

    if (sourceUrl) {
      try {
        const page = await safeFetch(sourceUrl, {
          timeoutMs: FETCH_MS,
          maxBytes: MAX_BYTES,
          overflow: "truncate",
          maxRedirects: 3,
          headers: {
            Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
            "User-Agent": "SmartCRM-competitor-brief/1.0",
          },
        });
        if (page.response.ok) {
          html = new TextDecoder("utf-8", { fatal: false }).decode(page.body);
          host = new URL(sourceUrl).hostname.replace(/^www\./, "");
        }
      } catch (error) {
        console.warn(
          "[competitor-brief] website read failed:",
          error instanceof Error ? error.message : error,
        );
      }
    }

    const claims = extractCompetitorBriefClaims({
      companyName: company.Title,
      htmlOrText: html,
      sourceUrl,
      overlap,
    });

    const finding = createSourceFinding({
      title: competitorBriefTitle(company.Title, host),
      url: sourceUrl,
      kind: "competitor",
      claims,
    });

    return NextResponse.json({ finding });
  } catch (error) {
    if (error instanceof SharePointServiceError && error.statusCode === 404) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }
    console.warn(
      "[competitor-brief] failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json(
      { error: "Could not collect competitor knowledge" },
      { status: 500 },
    );
  }
}
