/**
 * Idempotent Phase 2 backfill for Unified Outlook Calendar & SmartCRM Activity Linking.
 *
 * Populates:
 * 1. Contact.primaryEmail (normalized lowercase from Contact.emails JSON[])
 * 2. Activity.projectId (from details.ProjectId where matching ProjectWorkspace.id)
 * 3. ActivityContact (from details.Stakeholders[].contactId and resolvable details.Contact)
 * 4. ActivityCompany (from Activity.companyId)
 *
 * Deliberately does NOT call Microsoft Graph in bulk; legacy TeamsEventId-only rows
 * hydrate outlookICalUid lazily on first Graph touch.
 *
 * Usage: npx tsx scripts/backfill-calendar-activity-links.ts
 */

import "dotenv/config";
import { getPrisma } from "../src/lib/prisma";
import { toContactTrackingId } from "../src/lib/prisma-mappers";
import type { Activity } from "../src/types/activity";

function extractPrimaryEmail(emails: unknown): string | null {
  if (!Array.isArray(emails)) return null;
  const entries = emails.filter(
    (entry): entry is { address?: unknown; isPrimary?: unknown } =>
      Boolean(entry && typeof entry === "object"),
  );
  const primary = entries.find((e) => e.isPrimary === true) ?? entries[0];
  const raw = typeof primary?.address === "string" ? primary.address.trim().toLowerCase() : "";
  return raw.includes("@") ? raw : null;
}

async function main() {
  const prisma = getPrisma();

  // 1. Backfill Contact.primaryEmail
  const contacts = await prisma.contact.findMany({
    select: {
      id: true,
      fullName: true,
      firstName: true,
      lastName: true,
      emails: true,
      primaryEmail: true,
      companyId: true,
    },
  });

  const contactByKey = new Map<string, string>();
  const contactByName = new Map<string, string[]>();
  let updatedEmails = 0;

  for (const contact of contacts) {
    contactByKey.set(contact.id, contact.id);
    contactByKey.set(toContactTrackingId(contact.id), contact.id);

    const names = [
      contact.fullName?.trim(),
      `${contact.firstName ?? ""} ${contact.lastName ?? ""}`.trim(),
    ].filter((n): n is string => Boolean(n));
    for (const name of names) {
      const key = name.toLowerCase();
      const bucket = contactByName.get(key) ?? [];
      if (!bucket.includes(contact.id)) bucket.push(contact.id);
      contactByName.set(key, bucket);
    }

    const derived = extractPrimaryEmail(contact.emails);
    if (derived && contact.primaryEmail !== derived) {
      await prisma.contact.update({
        where: { id: contact.id },
        data: { primaryEmail: derived },
      });
      updatedEmails += 1;
    }
  }

  // 2. Load valid ProjectWorkspace IDs
  const projects = await prisma.projectWorkspace.findMany({ select: { id: true } });
  const validProjectIds = new Set(projects.map((p) => p.id));

  // 3. Backfill Activity.projectId, ActivityContact, and ActivityCompany
  const activities = await prisma.activity.findMany({
    select: {
      id: true,
      companyId: true,
      projectId: true,
      details: true,
    },
  });

  let updatedProjects = 0;
  let insertedContacts = 0;
  let insertedCompanies = 0;

  for (const row of activities) {
    const details = (row.details && typeof row.details === "object"
      ? row.details
      : {}) as Partial<Activity>;

    // 3a. ProjectId
    const detailProjectId = typeof details.ProjectId === "string" ? details.ProjectId.trim() : "";
    if (!row.projectId && detailProjectId && validProjectIds.has(detailProjectId)) {
      await prisma.activity.update({
        where: { id: row.id },
        data: { projectId: detailProjectId },
      });
      updatedProjects += 1;
    }

    // 3b. ActivityCompany from existing scalar Activity.companyId
    if (row.companyId) {
      const res = await prisma.activityCompany.createMany({
        data: [{ activityId: row.id, companyId: row.companyId }],
        skipDuplicates: true,
      });
      insertedCompanies += res.count;
    }

    // 3c. ActivityContact from Stakeholders[].contactId & resolvable Contact
    const contactRows: Array<{ activityId: string; contactId: string; source: string; role?: string }> = [];
    const seen = new Set<string>();

    const resolveSingleName = (rawName: string | undefined): string | null => {
      const trimmed = rawName?.trim() ?? "";
      if (!trimmed) return null;
      const byId = contactByKey.get(trimmed);
      if (byId) return byId;
      const matches = contactByName.get(trimmed.toLowerCase()) ?? [];
      return matches.length === 1 ? matches[0] : null;
    };

    for (const person of details.Stakeholders ?? []) {
      const resolvedId =
        (person.contactId ? contactByKey.get(person.contactId.trim()) : undefined) ??
        resolveSingleName(person.name);
      if (!resolvedId || seen.has(resolvedId)) continue;
      seen.add(resolvedId);
      contactRows.push({
        activityId: row.id,
        contactId: resolvedId,
        source: details.TeamsEventId ? "outlook_matched" : "manual_added",
        role: person.role?.trim() || undefined,
      });
    }

    const primaryContactTitle = details.Contact?.Title;
    const resolvedPrimary = resolveSingleName(primaryContactTitle);
    if (resolvedPrimary && !seen.has(resolvedPrimary)) {
      seen.add(resolvedPrimary);
      contactRows.push({
        activityId: row.id,
        contactId: resolvedPrimary,
        source: "manual_added",
      });
    }

    if (contactRows.length > 0) {
      const res = await prisma.activityContact.createMany({
        data: contactRows,
        skipDuplicates: true,
      });
      insertedContacts += res.count;
    }
  }

  console.log(
    JSON.stringify({
      event: "backfill_calendar_activity_links_complete",
      contactsScanned: contacts.length,
      primaryEmailsUpdated: updatedEmails,
      activitiesScanned: activities.length,
      projectIdsBackfilled: updatedProjects,
      activityContactsInserted: insertedContacts,
      activityCompaniesInserted: insertedCompanies,
    }),
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("[backfill-calendar-activity-links] failed:", error);
    process.exit(1);
  });
