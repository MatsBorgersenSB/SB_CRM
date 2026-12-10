import "server-only";

import { findPrismaCompanyByRouteKey } from "@/lib/resolve-company-route";
import { findPrismaContactByIdOrEmail } from "@/lib/resolve-contact-route";
import { isPrismaConnectionError, withPrismaRetry } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma";
import {
  mapPrismaContactToApp,
  stableNumericId,
  toCompanyTrackingId,
  toContactTrackingId,
} from "@/lib/prisma-mappers";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { assertExternalContactEmail } from "@/lib/internal-colleague";
import { readCompanies } from "@/lib/pipeline-db";
import { buildContactTitle } from "@/types/contact";
import type {
  Contact,
  ContactListRole,
  ContactStatus,
  CreateContactInput,
  RelationshipLevel,
  UpdateContactInput,
} from "@/types/contact";
import type {
  CareerHistoryEntry,
  CompanyTransferRecord,
  EmploymentStatus,
} from "@/types/contact-lifecycle";

type ContactMeta = {
  role?: ContactListRole | string;
  relationshipLevel?: RelationshipLevel | string;
  employmentStatus?: EmploymentStatus | string;
  careerHistory?: CareerHistoryEntry[];
  companyTransfers?: CompanyTransferRecord[];
};

function lifecycleId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function publicCompanyRef(row: {
  id: string;
  code?: string | null;
  name: string;
}): { companyId: string; companyName: string } {
  return {
    companyId: row.code?.trim() || toCompanyTrackingId(row.id),
    companyName: row.name,
  };
}

function companyRefFromPatch(
  patch: UpdateContactInput,
): string | number | undefined {
  if (!patch.Company) return undefined;
  return "CompanyID" in patch.Company ? patch.Company.CompanyID : patch.Company.Id;
}

async function prismaRegistryAvailable(): Promise<boolean> {
  try {
    await withPrismaRetry((prisma) => prisma.contact.findFirst({ select: { id: true } }));
    return true;
  } catch (error) {
    if (!isPrismaConnectionError(error)) {
      console.warn(
        "[contact-registry] Prisma unavailable:",
        error instanceof Error ? error.message : error,
      );
    }
    return false;
  }
}

function parseContactMeta(personalNotes: string | null | undefined): ContactMeta {
  if (!personalNotes?.trim()) return {};
  try {
    const parsed = JSON.parse(personalNotes) as ContactMeta;
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // plain-text notes — ignore
  }
  return {};
}

function serializeContactMeta(
  existingNotes: string | null | undefined,
  patch: UpdateContactInput | CreateContactInput,
): string | null {
  const current = parseContactMeta(existingNotes);
  const next: ContactMeta = {
    ...current,
    ...(patch.Role !== undefined ? { role: patch.Role } : {}),
    ...(patch.RelationshipLevel !== undefined
      ? { relationshipLevel: patch.RelationshipLevel }
      : {}),
    ...(patch.EmploymentStatus !== undefined
      ? { employmentStatus: patch.EmploymentStatus }
      : {}),
  };

  if (!next.role && !next.relationshipLevel && !next.employmentStatus) {
    // Preserve non-JSON notes
    if (existingNotes && !existingNotes.trim().startsWith("{")) return existingNotes;
    return null;
  }

  return JSON.stringify(next);
}

function toPrismaContactStatus(
  status: ContactStatus | undefined,
  archived?: boolean,
): "active" | "archived" {
  if (archived || status === "Inactive" || status === "Archived") return "archived";
  return "active";
}

function buildPhoneNumbers(patch: {
  Phone?: string;
  Mobile?: string;
}): Array<{ number: string; type: string; isPrimary: boolean }> {
  const phones: Array<{ number: string; type: string; isPrimary: boolean }> = [];
  if (patch.Phone?.trim()) {
    phones.push({ number: patch.Phone.trim(), type: "office", isPrimary: true });
  }
  if (patch.Mobile?.trim()) {
    phones.push({
      number: patch.Mobile.trim(),
      type: "mobile",
      isPrimary: phones.length === 0,
    });
  }
  return phones;
}

async function loadMappedContact(prismaId: string): Promise<Contact> {
  const row = await withPrismaRetry((prisma) =>
    prisma.contact.findUniqueOrThrow({
      where: { id: prismaId },
      include: {
        company: { select: { id: true, name: true } },
        reportsTo: { select: { id: true, fullName: true, firstName: true, lastName: true } },
      },
    }),
  );

  const companyLookup = {
    Id: row.companyId ? stableNumericId(row.companyId) : 0,
    Title: row.company?.name ?? "Unknown company",
  };

  const mapped = mapPrismaContactToApp(row, companyLookup);
  try {
    const { enrichStoredOwner } = await import("@/lib/company-owner-server");
    mapped.ContactOwner = await enrichStoredOwner(mapped.ContactOwner);
  } catch {
    /* directory unavailable — keep mapped owner */
  }
  const meta = parseContactMeta(row.personalNotes);
  return {
    ...mapped,
    Role: (meta.role as ContactListRole) || mapped.Role,
    RelationshipLevel:
      (meta.relationshipLevel as RelationshipLevel) || mapped.RelationshipLevel,
    EmploymentStatus:
      (meta.employmentStatus as EmploymentStatus) || mapped.EmploymentStatus || "Active",
    CareerHistory: meta.careerHistory,
    CompanyTransfers: meta.companyTransfers,
    reportsToName:
      row.reportsTo?.fullName ||
      `${row.reportsTo?.firstName ?? ""} ${row.reportsTo?.lastName ?? ""}`.trim() ||
      undefined,
    ContactID: toContactTrackingId(row.id),
  };
}

async function resolvePrismaCompanyId(companyRef: string | number | undefined): Promise<string | null> {
  if (companyRef === undefined || companyRef === null || companyRef === "") return null;
  const found = await findPrismaCompanyByRouteKey(String(companyRef));
  return found?.id ?? null;
}

async function resolvePrismaReportsToId(reportsToId: string | undefined): Promise<string | null> {
  const key = reportsToId?.trim();
  if (!key) return null;
  const found = await findPrismaContactByIdOrEmail(key);
  return found?.id ?? null;
}

export async function getRegistryContactById(
  id: string | number,
): Promise<Contact | null> {
  if (!(await prismaRegistryAvailable())) return null;
  const row = await findPrismaContactByIdOrEmail(String(id));
  if (!row) return null;
  return loadMappedContact(row.id);
}

export async function createRegistryContact(
  input: CreateContactInput,
): Promise<Contact | null> {
  assertExternalContactEmail(input.Email);
  if (!(await prismaRegistryAvailable())) return null;

  const companyRef =
    input.Company && "CompanyID" in input.Company
      ? input.Company.CompanyID
      : input.Company && "Id" in input.Company
        ? input.Company.Id
        : undefined;
  const companyId = await resolvePrismaCompanyId(companyRef ?? undefined);
  if (!companyId) return null;

  const firstName = input.FirstName.trim();
  const lastName = input.LastName.trim();
  const fullName = buildContactTitle(firstName, lastName);
  const jobTitle = input.JobTitle.trim() || input.Role;
  const personalNotes = serializeContactMeta(null, input);

  const created = await withPrismaRetry(async (prisma) =>
    prisma.contact.create({
      data: {
        firstName,
        lastName,
        fullName,
        jobTitle: jobTitle || null,
        linkedInUrl: input.LinkedInURL.trim() || null,
        buyingRole: input.buyingRole?.trim() || null,
        sentiment: input.sentiment?.trim() || null,
        influenceLevel: input.influenceLevel?.trim() || null,
        reportsToId: await resolvePrismaReportsToId(input.reportsToId ?? undefined),
        streetAddress: input.streetAddress?.trim() || null,
        postalCode: input.postalCode?.trim() || null,
        stateRegion: input.stateRegion?.trim() || null,
        countryCode: input.countryCode?.trim().toUpperCase() || null,
        continent: input.continent?.trim() || null,
        city: input.city?.trim() || null,
        country: input.country?.trim() || null,
        timezone: input.timezone?.trim() || null,
        isTimezoneOverridden: Boolean(input.isTimezoneOverridden),
        engagementCadence: input.engagementCadence?.trim() || null,
        backgroundNotes: input.backgroundNotes?.trim() || null,
        preferredLanguage: input.preferredLanguage?.trim() || null,
        status: toPrismaContactStatus(input.Status),
        companyId,
        ownerId: ownerIdFromPerson(input.ContactOwner),
        personalNotes,
        emails: input.Email.trim()
          ? [{ address: input.Email.trim().toLowerCase(), type: "work", isPrimary: true }]
          : [],
        primaryEmail: input.Email.trim() ? input.Email.trim().toLowerCase() : null,
        phoneNumbers: buildPhoneNumbers(input),
      },
    }),
  );

  const mapped = await loadMappedContact(created.id);
  await notifyContactOwner(null, null, mapped);
  return mapped;
}

async function notifyContactOwner(
  previousOwnerId: number | null,
  previousOwnerTitle: string | null,
  next: Contact,
): Promise<void> {
  const after = next.ContactOwner;
  if (!after?.Id) return;
  try {
    const { notifyOwnershipAssigned } = await import(
      "@/lib/notifications/living-signals"
    );
    await notifyOwnershipAssigned({
      kind: "contact",
      entityId: next.ContactID,
      subject:
        next.Title ||
        `${next.FirstName ?? ""} ${next.LastName ?? ""}`.trim() ||
        next.ContactID,
      assigneeId: after.Id,
      assigneeTitle: after.Title,
      previousOwnerId,
      previousOwnerTitle,
      companyName: next.Company?.Title ?? null,
    });
  } catch (error) {
    console.warn(
      "[contact] owner assign notify failed",
      error instanceof Error ? error.message : error,
    );
  }
}

export async function updateRegistryContact(
  id: string | number,
  patch: UpdateContactInput,
): Promise<Contact | null> {
  if (!(await prismaRegistryAvailable())) return null;

  const existing = await findPrismaContactByIdOrEmail(String(id));

  // Promote JSON-seeded CT-… contacts into Prisma on first save (local/CI only).
  if (!existing) {
    const { shouldFallbackToJsonPortfolio } = await import("@/lib/prisma-data");
    if (!shouldFallbackToJsonPortfolio()) return null;

    const companies = await readCompanies();
    let jsonContact: Contact | null = null;
    let jsonCompanyId = "";

    for (const company of companies) {
      const found = company.contacts.find(
        (contact) =>
          contact.ContactID === String(id) || String(contact.id) === String(id),
      );
      if (found) {
        jsonContact = found;
        jsonCompanyId = company.CompanyID;
        break;
      }
    }

    if (!jsonContact) return null;

    const prismaCompanyId =
      (await resolvePrismaCompanyId(companyRefFromPatch(patch))) ??
      (await resolvePrismaCompanyId(jsonCompanyId)) ??
      (await resolvePrismaCompanyId(jsonContact.Company?.Id));

    const firstName = patch.FirstName?.trim() ?? jsonContact.FirstName;
    const lastName = patch.LastName?.trim() ?? jsonContact.LastName;
    const jobTitle =
      patch.JobTitle?.trim() ||
      patch.Role ||
      jsonContact.JobTitle ||
      jsonContact.Role;
    const email = patch.Email?.trim() ?? jsonContact.Email;
    const phone = patch.Phone?.trim() ?? jsonContact.Phone;
    const mobile = patch.Mobile?.trim() ?? jsonContact.Mobile;
    const personalNotes = serializeContactMeta(null, {
      ...jsonContact,
      ...patch,
      Role: patch.Role ?? jsonContact.Role,
      RelationshipLevel: patch.RelationshipLevel ?? jsonContact.RelationshipLevel,
      EmploymentStatus: patch.EmploymentStatus ?? jsonContact.EmploymentStatus,
    });

    const created = await withPrismaRetry(async (prisma) =>
      prisma.contact.create({
        data: {
          id: jsonContact!.ContactID,
          firstName,
          lastName,
          fullName: buildContactTitle(firstName, lastName),
          jobTitle: jobTitle || null,
          linkedInUrl: (patch.LinkedInURL ?? jsonContact!.LinkedInURL).trim() || null,
          buyingRole: patch.buyingRole?.trim() || jsonContact!.buyingRole || null,
          sentiment: patch.sentiment?.trim() || jsonContact!.sentiment || null,
          influenceLevel:
            patch.influenceLevel?.trim() || jsonContact!.influenceLevel || null,
          reportsToId:
            (await resolvePrismaReportsToId(patch.reportsToId ?? jsonContact!.reportsToId)) ||
            null,
          streetAddress: patch.streetAddress?.trim() || jsonContact!.streetAddress || null,
          postalCode: patch.postalCode?.trim() || jsonContact!.postalCode || null,
          stateRegion: patch.stateRegion?.trim() || jsonContact!.stateRegion || null,
          countryCode: patch.countryCode?.trim()?.toUpperCase() || jsonContact!.countryCode || null,
          continent: patch.continent?.trim() || jsonContact!.continent || null,
          city: patch.city?.trim() || jsonContact!.city || null,
          country: patch.country?.trim() || jsonContact!.country || null,
          timezone: patch.timezone?.trim() || jsonContact!.timezone || null,
          isTimezoneOverridden:
            patch.isTimezoneOverridden ?? jsonContact!.isTimezoneOverridden ?? false,
          engagementCadence:
            patch.engagementCadence?.trim() || jsonContact!.engagementCadence || null,
          backgroundNotes:
            patch.backgroundNotes?.trim() || jsonContact!.backgroundNotes || null,
          preferredLanguage:
            patch.preferredLanguage?.trim() || jsonContact!.preferredLanguage || null,
          status: toPrismaContactStatus(
            patch.Status ?? jsonContact!.Status,
            patch.IsArchived ?? jsonContact!.IsArchived,
          ),
          companyId: prismaCompanyId,
          ownerId: ownerIdFromPerson(patch.ContactOwner ?? jsonContact!.ContactOwner),
          personalNotes,
          emails: email.trim()
            ? [{ address: email.trim().toLowerCase(), type: "work", isPrimary: true }]
            : [],
          primaryEmail: email.trim() ? email.trim().toLowerCase() : null,
          phoneNumbers: buildPhoneNumbers({ Phone: phone, Mobile: mobile }),
        },
      }),
    );

    const mapped = await loadMappedContact(created.id);
    if (patch.ContactOwner !== undefined) {
      await notifyContactOwner(
        jsonContact.ContactOwner?.Id ?? null,
        jsonContact.ContactOwner?.Title ?? null,
        mapped,
      );
    }
    return mapped;
  }

  const previousOwnerId =
    existing.ownerId && existing.ownerId !== "system" && Number.isFinite(Number(existing.ownerId))
      ? Number(existing.ownerId)
      : null;

  const data: Record<string, unknown> = {};

  if (patch.FirstName !== undefined || patch.LastName !== undefined) {
    const firstName = patch.FirstName?.trim() ?? existing.firstName ?? "";
    const lastName = patch.LastName?.trim() ?? existing.lastName ?? "";
    data.firstName = firstName;
    data.lastName = lastName;
    data.fullName =
      patch.Title?.trim() || buildContactTitle(firstName, lastName) || existing.fullName;
  } else if (patch.Title !== undefined) {
    data.fullName = patch.Title.trim();
  }

  if (patch.JobTitle !== undefined || patch.Role !== undefined) {
    data.jobTitle = (patch.JobTitle?.trim() || patch.Role || existing.jobTitle || null) as
      | string
      | null;
  }

  if (patch.LinkedInURL !== undefined) {
    data.linkedInUrl = patch.LinkedInURL.trim() || null;
  }
  if (patch.buyingRole !== undefined) data.buyingRole = patch.buyingRole.trim() || null;
  if (patch.sentiment !== undefined) data.sentiment = patch.sentiment.trim() || null;
  if (patch.influenceLevel !== undefined) {
    data.influenceLevel = patch.influenceLevel.trim() || null;
  }
  if (patch.reportsToId !== undefined) {
    data.reportsToId = await resolvePrismaReportsToId(patch.reportsToId) || null;
  }
  if (patch.streetAddress !== undefined) {
    data.streetAddress = patch.streetAddress.trim() || null;
  }
  if (patch.postalCode !== undefined) {
    data.postalCode = patch.postalCode.trim() || null;
  }
  if (patch.stateRegion !== undefined) {
    data.stateRegion = patch.stateRegion.trim() || null;
  }
  if (patch.countryCode !== undefined) {
    data.countryCode = patch.countryCode.trim().toUpperCase() || null;
  }
  if (patch.continent !== undefined) {
    data.continent = patch.continent.trim() || null;
  }
  if (patch.city !== undefined) data.city = patch.city.trim() || null;
  if (patch.country !== undefined) data.country = patch.country.trim() || null;
  if (patch.timezone !== undefined) data.timezone = patch.timezone.trim() || null;
  if (patch.isTimezoneOverridden !== undefined) {
    data.isTimezoneOverridden = patch.isTimezoneOverridden;
  }
  if (patch.engagementCadence !== undefined) {
    data.engagementCadence = patch.engagementCadence.trim() || null;
  }
  if (patch.backgroundNotes !== undefined) {
    data.backgroundNotes = patch.backgroundNotes.trim() || null;
  }
  if (patch.preferredLanguage !== undefined) {
    data.preferredLanguage = patch.preferredLanguage.trim() || null;
  }

  if (patch.Status !== undefined || patch.IsArchived !== undefined) {
    data.status = toPrismaContactStatus(patch.Status, patch.IsArchived);
  }

  if (patch.ContactOwner !== undefined) {
    data.ownerId = ownerIdFromPerson(patch.ContactOwner);
  }

  if (patch.Email !== undefined) {
    const normalizedEmail = patch.Email.trim().toLowerCase();
    data.emails = (normalizedEmail
      ? [{ address: normalizedEmail, type: "work", isPrimary: true }]
      : []) as Prisma.InputJsonValue[];
    data.primaryEmail = normalizedEmail || null;
  }

  if (patch.Phone !== undefined || patch.Mobile !== undefined) {
    data.phoneNumbers = buildPhoneNumbers({
      Phone: patch.Phone ?? undefined,
      Mobile: patch.Mobile ?? undefined,
    }) as Prisma.InputJsonValue[];
  }

  let nextNotes = existing.personalNotes;
  if (
    patch.Role !== undefined ||
    patch.RelationshipLevel !== undefined ||
    patch.EmploymentStatus !== undefined
  ) {
    nextNotes = serializeContactMeta(existing.personalNotes, patch);
  }

  if (patch.Company) {
    const companyRef = companyRefFromPatch(patch);
    const targetRow = await findPrismaCompanyByRouteKey(String(companyRef ?? ""));
    if (!targetRow) {
      throw new Error(`Company not found: ${companyRef}`);
    }

    if (targetRow.id !== existing.companyId) {
      data.companyId = targetRow.id;
      const transferDate = new Date().toISOString().slice(0, 10);
      const meta = parseContactMeta(nextNotes);
      const source = existing.company
        ? publicCompanyRef(existing.company)
        : {
            companyId: existing.companyId
              ? toCompanyTrackingId(existing.companyId)
              : "unknown",
            companyName: "Unknown company",
          };
      const target = publicCompanyRef(targetRow);
      const createdAt =
        "createdAt" in existing && existing.createdAt instanceof Date
          ? existing.createdAt.toISOString().slice(0, 10)
          : transferDate;

      let careerHistory: CareerHistoryEntry[] = Array.isArray(meta.careerHistory)
        ? [...meta.careerHistory]
        : [];
      if (careerHistory.length === 0 && existing.companyId) {
        careerHistory = [
          {
            id: lifecycleId("career"),
            companyId: source.companyId,
            companyName: source.companyName,
            role: meta.role || existing.jobTitle || "",
            jobTitle: existing.jobTitle || "",
            startDate: createdAt,
            endDate: null,
          },
        ];
      }
      careerHistory = careerHistory.map((entry) =>
        entry.companyId === source.companyId && entry.endDate === null
          ? { ...entry, endDate: transferDate }
          : entry,
      );
      careerHistory.push({
        id: lifecycleId("career"),
        companyId: target.companyId,
        companyName: target.companyName,
        role: patch.Role ?? meta.role ?? existing.jobTitle ?? "",
        jobTitle: patch.JobTitle?.trim() || existing.jobTitle || "",
        startDate: transferDate,
        endDate: null,
      });

      const companyTransfers: CompanyTransferRecord[] = [
        ...(Array.isArray(meta.companyTransfers) ? meta.companyTransfers : []),
        {
          id: lifecycleId("transfer"),
          previousCompanyId: source.companyId,
          previousCompanyName: source.companyName,
          newCompanyId: target.companyId,
          newCompanyName: target.companyName,
          transferDate,
          preservedReferences: {
            activities: 0,
            documents: 0,
            opportunities: 0,
            emails: 0,
          },
        },
      ];

      nextNotes = JSON.stringify({
        ...meta,
        role: patch.Role ?? meta.role,
        relationshipLevel: patch.RelationshipLevel ?? meta.relationshipLevel,
        employmentStatus: patch.EmploymentStatus ?? meta.employmentStatus,
        careerHistory,
        companyTransfers,
      });
    }
  }

  if (nextNotes !== existing.personalNotes) {
    data.personalNotes = nextNotes;
  }

  const updated = await withPrismaRetry(async (prisma) =>
    prisma.contact.update({
      where: { id: existing.id },
      data: data as Prisma.ContactUpdateInput,
    }),
  );

  const mapped = await loadMappedContact(updated.id);
  if (patch.ContactOwner !== undefined) {
    await notifyContactOwner(previousOwnerId, null, mapped);
  }
  return mapped;
}

export async function deleteRegistryContact(id: string | number): Promise<boolean> {
  if (!(await prismaRegistryAvailable())) return false;
  const existing = await findPrismaContactByIdOrEmail(String(id));
  if (!existing) return false;

  await withPrismaRetry((prisma) =>
    prisma.contact.update({
      where: { id: existing.id },
      data: { status: "archived" },
    }),
  );
  return true;
}

export type IndexedContactLookupRow = {
  id: string;
  contactId: string;
  fullName: string;
  email: string;
  jobTitle: string | null;
  companyId: string | null;
  companyCode: string | null;
  companyName: string | null;
  companyTypes: string[];
};

function extractNormalizedEmailsFromJson(emails: unknown): string[] {
  if (!Array.isArray(emails)) return [];
  const out: string[] = [];
  for (const item of emails) {
    if (!item || typeof item !== "object") continue;
    const raw = (item as { address?: unknown }).address;
    if (typeof raw === "string" && raw.trim().includes("@")) {
      out.push(raw.trim().toLowerCase());
    }
  }
  return out;
}

export const CONTACT_EMAIL_LOOKUP_SELECT = {
  id: true,
  fullName: true,
  firstName: true,
  lastName: true,
  jobTitle: true,
  primaryEmail: true,
  emails: true,
  companyId: true,
  company: {
    select: {
      id: true,
      code: true,
      name: true,
      types: true,
      companyType: true,
    },
  },
} as const satisfies Prisma.ContactSelect;

function resolveLookupCompanyTypes(
  company: { types?: string[] | null; companyType?: string | null } | null | undefined,
): string[] {
  if (!company) return [];
  if (Array.isArray(company.types) && company.types.length > 0) {
    return company.types;
  }
  return company.companyType?.trim() ? [company.companyType.trim()] : [];
}

/**
 * Indexed lookup of active contacts by normalized lowercase email addresses.
 * Uses `Contact.primaryEmail` index first, with a narrow fallback for un-backfilled rows
 * where `primaryEmail IS NULL`.
 */
export async function findContactsByEmails(
  rawEmails: string[],
): Promise<Map<string, IndexedContactLookupRow>> {
  const normalized = [
    ...new Set(
      rawEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes("@")),
    ),
  ];
  const result = new Map<string, IndexedContactLookupRow>();
  if (normalized.length === 0) return result;
  if (!(await prismaRegistryAvailable())) return result;

  const indexedRows = await withPrismaRetry((prisma) =>
    prisma.contact.findMany({
      where: {
        status: "active",
        primaryEmail: { in: normalized },
      },
      select: CONTACT_EMAIL_LOOKUP_SELECT,
    }),
  );

  for (const row of indexedRows) {
    const email = row.primaryEmail?.trim().toLowerCase() ?? "";
    if (!email || result.has(email)) continue;
    const fullName =
      row.fullName?.trim() ||
      `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() ||
      email;
    result.set(email, {
      id: row.id,
      contactId: toContactTrackingId(row.id),
      fullName,
      email,
      jobTitle: row.jobTitle ?? null,
      companyId: row.companyId ?? null,
      companyCode: row.company?.code ?? null,
      companyName: row.company?.name ?? null,
      companyTypes: resolveLookupCompanyTypes(row.company),
    });
  }

  // Fallback only for emails not yet matched when legacy rows still have primaryEmail = null
  const missing = normalized.filter((e) => !result.has(e));
  if (missing.length > 0) {
    const missingSet = new Set(missing);
    const unbackfilled = await withPrismaRetry((prisma) =>
      prisma.contact.findMany({
        where: {
          status: "active",
          primaryEmail: null,
        },
        select: CONTACT_EMAIL_LOOKUP_SELECT,
        take: 1000,
      }),
    );

    for (const row of unbackfilled) {
      const addresses = extractNormalizedEmailsFromJson(row.emails);
      const matched = addresses.find((a) => missingSet.has(a));
      if (!matched || result.has(matched)) continue;
      const fullName =
        row.fullName?.trim() ||
        `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() ||
        matched;
      result.set(matched, {
        id: row.id,
        contactId: toContactTrackingId(row.id),
        fullName,
        email: matched,
        jobTitle: row.jobTitle ?? null,
        companyId: row.companyId ?? null,
        companyCode: row.company?.code ?? null,
        companyName: row.company?.name ?? null,
        companyTypes: resolveLookupCompanyTypes(row.company),
      });
    }
  }

  return result;
}

/**
 * Re-point ActivityContact links when merging a duplicate Contact into a surviving Contact,
 * preserving manual_added provenance over outlook_matched on conflict.
 */
export async function reassignActivityContactsOnMerge(
  sourceContactId: string,
  targetContactId: string,
): Promise<number> {
  if (!sourceContactId || !targetContactId || sourceContactId === targetContactId) return 0;
  if (!(await prismaRegistryAvailable())) return 0;

  return withPrismaRetry((prisma) =>
    prisma.$transaction(async (tx) => {
      const sourceLinks = await tx.activityContact.findMany({
        where: { contactId: sourceContactId },
      });
      if (sourceLinks.length === 0) return 0;

      let moved = 0;
      for (const link of sourceLinks) {
        const existing = await tx.activityContact.findUnique({
          where: {
            activityId_contactId: {
              activityId: link.activityId,
              contactId: targetContactId,
            },
          },
        });
        if (existing) {
          if (existing.source !== "manual_added" && link.source === "manual_added") {
            await tx.activityContact.update({
              where: { id: existing.id },
              data: { source: "manual_added" },
            });
          }
          await tx.activityContact.delete({ where: { id: link.id } });
        } else {
          await tx.activityContact.update({
            where: { id: link.id },
            data: { contactId: targetContactId },
          });
          moved += 1;
        }
      }
      return moved;
    }),
  );
}
