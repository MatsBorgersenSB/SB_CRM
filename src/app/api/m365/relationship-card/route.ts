import { NextResponse } from "next/server";
import {
  buildM365RelationshipCard,
} from "@/lib/m365";
import { m365Error, m365Json } from "@/lib/m365/api-response";
import { mergeLiveMailIntoEvidence } from "@/lib/company-correspondence";
import { loadM365PaneContext } from "@/lib/m365/pane-context";
import { getPrisma } from "@/lib/prisma";
import { readProjects } from "@/lib/project-db";
import { getProjectsForCompany } from "@/lib/project-team-utils";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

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

  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId");
  const emails = [
    ...searchParams.getAll("email"),
    ...(searchParams.get("emails")?.split(",") ?? []),
  ]
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.includes("@"));
  const email = emails[0];
  const projectName = searchParams.get("projectName");

  if (!companyId && emails.length === 0) {
    return m365Error("Provide companyId or email query parameter", 400);
  }

  try {
    const { ctx, resolved, correspondence: stored } = await loadM365PaneContext({
      email,
      emails,
      companyId,
    });

    if (!resolved) {
      return m365Error("No matching account found for this context", 404);
    }

    // FS-012: Relationship Card only when the person exists.
    // Company-only match (domain) must go to Relationship Intake — ask to add contact.
    if (emails.length > 0 && !companyId && !resolved.contact) {
      return m365Error("No matching contact for this email", 404, {
        code: "CONTACT_MISSING",
        companyId: resolved.company.CompanyID,
        companyName: resolved.company.Title,
      });
    }

    let correspondence = mergeLiveMailIntoEvidence(stored, {
      liveCorrespondentEmail: resolved.contact?.Email || email,
      liveProjectName: projectName,
    });

    // Learn from project membership + project-tagged mail for this sender.
    if (correspondence.projectLinkedCount === 0) {
      const projects = await readProjects();
      const linkedProjects = getProjectsForCompany(
        resolved.company.CompanyID,
        projects,
      );
      const prisma = getPrisma();
      const normalizedEmail = email?.trim().toLowerCase();
      const tagged = normalizedEmail
        ? await prisma.emailMessageRecord.findFirst({
            where: {
              isDeletedInSource: false,
              projectId: { not: null },
              OR: [
                { senderEmail: normalizedEmail },
                { recipientEmails: { has: normalizedEmail } },
              ],
            },
            select: { projectName: true, projectId: true },
            orderBy: { sentAt: "desc" },
          })
        : null;

      const inferredName =
        projectName?.trim() ||
        tagged?.projectName?.trim() ||
        linkedProjects[0]?.name ||
        null;

      if (inferredName || linkedProjects.length > 0 || tagged?.projectId) {
        correspondence = {
          ...correspondence,
          messageCount: Math.max(correspondence.messageCount, 1),
          projectLinkedCount: Math.max(correspondence.projectLinkedCount, 1),
          projectNames:
            inferredName && !correspondence.projectNames.includes(inferredName)
              ? [...correspondence.projectNames, inferredName]
              : correspondence.projectNames,
          lastSentAt: correspondence.lastSentAt ?? new Date().toISOString(),
        };
      }
    }

    return m365Json(
      buildM365RelationshipCard(resolved.company, ctx, {
        correspondence,
        contact: resolved.contact,
      }),
    );
  } catch {
    return m365Error("Failed to build relationship card intelligence", 500);
  }
}
