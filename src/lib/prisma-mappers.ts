import { salesStageFromRegistry } from "@/lib/sales-pipelines";
import type { Company, CompanyIndustry, CompanyStatus } from "@/types/company";
import { resolveCompanyIndustry } from "@/types/company";
import { normalizeCompanySectors } from "@/lib/company-sectors";
import type { CompanyType } from "@/types/company-type";
import { canonicalizeCompanyType } from "@/types/company-type";
import { personFromStoredOwnerId } from "@/lib/company-owner";
import type {
  BuyingRole,
  Contact,
  ContactListRole,
  ContactSentiment,
  ContactStatus,
  EngagementCadence,
  InfluenceLevel,
  RelationshipLevel,
} from "@/types/contact";
import type { EmploymentStatus } from "@/types/contact-lifecycle";
import {
  BUYING_ROLES,
  ENGAGEMENT_CADENCES,
  resolveContactListRole,
  suggestContactListRoleFromTitle,
} from "@/types/contact";
import type {
  CompanyRole,
  PipelineCurrency,
  PipelineRow,
  PipelineStatus,
  PipelineTeamMember,
} from "@/types/pipeline";
import { COMPANY_ROLES } from "@/types/pipeline";
import type { OpportunityUnderstandingCapture } from "@/types/opportunity-understanding";
import { isUnderstandingFieldId } from "@/types/opportunity-understanding";
import { isSalesMotion } from "@/types/sales-motion";
import { parseSourceFindings } from "@/lib/source-findings";
import { parseQueryPack } from "@/lib/query-pack";
import type {
  Company as PrismaCompany,
  Contact as PrismaContact,
  Opportunity as PrismaOpportunity,
  OpportunityStage,
  OpportunityStatus as PrismaOpportunityStatus,
} from "@/generated/prisma";

/** Contact row for list/sidebar maps — notes and address trees are optional. */
export type PrismaContactListRow = Pick<
  PrismaContact,
  "id" | "firstName" | "lastName" | "fullName" | "jobTitle" | "emails" | "phoneNumbers" | "status"
> &
  Partial<PrismaContact>;

type PrismaCompanyWithRelations = Omit<PrismaCompany, "documentKnowledge"> & {
  documentKnowledge?: PrismaCompany["documentKnowledge"];
  contacts: PrismaContactListRow[];
  opportunities: Array<Pick<PrismaOpportunity, "id">>;
};

type PrismaOpportunityWithCompany = Pick<
  PrismaOpportunity,
  | "id"
  | "code"
  | "name"
  | "currency"
  | "companyRole"
  | "nextStep"
  | "stage"
  | "status"
  | "value"
  | "probability"
  | "expectedCloseDate"
  | "ownerId"
  | "offeringIds"
  | "team"
> & {
  dealModel?: string | null;
  understanding?: PrismaOpportunity["understanding"];
  sharepointFolderId?: string | null;
  sharepointFolderUrl?: string | null;
  sharepointFolderPath?: string | null;
  companyId?: string | null;
  company?: (Pick<PrismaCompany, "id" | "name"> & { code?: string | null }) | null;
};

/** Stable positive int from a UUID/string for SharePoint-shaped numeric ids. */
export function stableNumericId(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) || 1;
}

export function toCompanyTrackingId(prismaId: string): string {
  const trimmed = prismaId.trim();
  if (/^CO-[A-Z0-9]+$/i.test(trimmed)) return trimmed.toUpperCase();
  return `CO-${trimmed.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export function toContactTrackingId(prismaId: string): string {
  const trimmed = prismaId.trim();
  if (/^CT-[A-Z0-9]+$/i.test(trimmed)) return trimmed.toUpperCase();
  return `CT-${trimmed.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

function emailFromJsonEntry(entry: unknown): string {
  if (typeof entry === "string") return entry.trim();
  if (!entry || typeof entry !== "object") return "";
  const row = entry as { address?: unknown; email?: unknown };
  if (typeof row.address === "string") return row.address.trim();
  if (typeof row.email === "string") return row.email.trim();
  return "";
}

function primaryEmail(emails: unknown): string {
  if (!Array.isArray(emails) || emails.length === 0) return "";
  const primary = emails.find(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      "isPrimary" in entry &&
      (entry as { isPrimary?: boolean }).isPrimary,
  );
  return emailFromJsonEntry(primary) || emailFromJsonEntry(emails[0]);
}

function contactMetaFromNotes(personalNotes: string | null | undefined): {
  role?: string;
  relationshipLevel?: string;
  employmentStatus?: string;
  careerHistory?: Contact["CareerHistory"];
  companyTransfers?: Contact["CompanyTransfers"];
} {
  const raw = personalNotes?.trim();
  if (!raw?.startsWith("{")) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    return {
      role: typeof parsed.role === "string" ? parsed.role : undefined,
      relationshipLevel:
        typeof parsed.relationshipLevel === "string" ? parsed.relationshipLevel : undefined,
      employmentStatus:
        typeof parsed.employmentStatus === "string" ? parsed.employmentStatus : undefined,
      careerHistory: Array.isArray(parsed.careerHistory)
        ? (parsed.careerHistory as Contact["CareerHistory"])
        : undefined,
      companyTransfers: Array.isArray(parsed.companyTransfers)
        ? (parsed.companyTransfers as Contact["CompanyTransfers"])
        : undefined,
    };
  } catch {
    return {};
  }
}

function primaryPhone(phones: unknown, preferMobile = false): string {
  if (!Array.isArray(phones) || phones.length === 0) return "";
  const typed = phones.filter(
    (entry): entry is { number?: string; type?: string; isPrimary?: boolean } =>
      Boolean(entry && typeof entry === "object"),
  );
  if (preferMobile) {
    const mobile = typed.find((entry) => /mobile|cell/i.test(entry.type ?? ""));
    if (mobile?.number) return mobile.number;
  }
  const primary = typed.find((entry) => entry.isPrimary);
  return primary?.number ?? typed[0]?.number ?? "";
}

function mapCompanyTypes(types: string[]): CompanyType[] {
  const mapped = types
    .map((type) => canonicalizeCompanyType(type))
    .filter((type): type is CompanyType => Boolean(type));
  return mapped.length > 0 ? mapped : ["Unclassified"];
}

function mapIndustry(industry: string | null | undefined): CompanyIndustry {
  const resolved = resolveCompanyIndustry(industry);
  // Keep legacy default only when truly empty — never coerce custom sectors away.
  return resolved || "Other";
}

function mapCompanyStatus(
  status: PrismaCompany["status"],
  types: string[],
): CompanyStatus {
  if (status === "archived") return "Inactive";
  const canonical = types.map((type) => canonicalizeCompanyType(type));
  if (canonical.includes("Customer")) return "Contracted";
  if (canonical.includes("Prospect")) return "Prospecting";
  return "Active";
}

function mapContactRole(jobTitle: string | null | undefined): ContactListRole {
  const suggested = suggestContactListRoleFromTitle(jobTitle);
  if (suggested) return suggested;
  const resolved = resolveContactListRole(jobTitle);
  // Keep free-text titles as role when no preset fits — never invent Plant Manager.
  return resolved || "Other";
}

function mapContactStatus(status: PrismaContact["status"]): ContactStatus {
  return status === "archived" ? "Inactive" : "Active";
}

function mapRelationshipLevel(jobTitle: string | null | undefined): RelationshipLevel {
  const title = (jobTitle ?? "").toLowerCase();
  if (/ceo|cfo|chief|executive|sponsor/.test(title)) return "Strategic";
  if (/manager|director|head|cto/.test(title)) return "Operational";
  return "Tactical";
}

function mapBuyingRole(value: string | null | undefined): BuyingRole | undefined {
  if (!value?.trim()) return undefined;
  return BUYING_ROLES.includes(value as BuyingRole) ? (value as BuyingRole) : undefined;
}

function mapSentiment(value: string | null | undefined): ContactSentiment | undefined {
  if (!value) return undefined;
  const allowed: ContactSentiment[] = [
    "Champion / Promoter",
    "Neutral",
    "Detractor / Skeptic",
  ];
  return allowed.includes(value as ContactSentiment) ? (value as ContactSentiment) : undefined;
}

function mapInfluenceLevel(value: string | null | undefined): InfluenceLevel | undefined {
  if (!value) return undefined;
  const allowed: InfluenceLevel[] = ["High", "Medium", "Low"];
  return allowed.includes(value as InfluenceLevel) ? (value as InfluenceLevel) : undefined;
}

function mapEngagementCadence(value: string | null | undefined): EngagementCadence | undefined {
  if (!value?.trim()) return undefined;
  return ENGAGEMENT_CADENCES.includes(value as EngagementCadence)
    ? (value as EngagementCadence)
    : undefined;
}

/** Map Prisma owner ids onto SharePoint-shaped person fields. */
function mapOwnerPerson(ownerId: string | null | undefined): {
  Id: number;
  Title: string;
} | null {
  const mapped = personFromStoredOwnerId(ownerId);
  if (!mapped) return null;
  if (mapped.Id > 0) return mapped;
  if (mapped.Title.trim()) {
    return { Id: stableNumericId(mapped.Title), Title: mapped.Title };
  }
  return null;
}

export function mapPrismaContactToApp(
  contact: PrismaContactListRow,
  companyLookup: { Id: number; Title: string },
): Contact {
  const firstName = contact.firstName?.trim() || "";
  const lastName = contact.lastName?.trim() || "";
  const title =
    contact.fullName?.trim() ||
    `${firstName} ${lastName}`.trim() ||
    primaryEmail(contact.emails) ||
    "Unknown contact";
  const meta = contactMetaFromNotes(contact.personalNotes);

  return {
    id: stableNumericId(contact.id),
    ContactID: toContactTrackingId(contact.id),
    Title: title,
    FirstName: firstName || title.split(" ")[0] || "Unknown",
    LastName: lastName || title.split(" ").slice(1).join(" ") || "",
    Company: companyLookup,
    JobTitle: contact.jobTitle?.trim() || "",
    Role: (meta.role as ContactListRole) || mapContactRole(contact.jobTitle),
    Email: primaryEmail(contact.emails),
    Phone: primaryPhone(contact.phoneNumbers, false),
    Mobile: primaryPhone(contact.phoneNumbers, true),
    LinkedInURL: contact.linkedInUrl?.trim() || "",
    Status: mapContactStatus(contact.status),
    RelationshipLevel:
      (meta.relationshipLevel as RelationshipLevel) || mapRelationshipLevel(contact.jobTitle),
    buyingRole: mapBuyingRole(contact.buyingRole),
    sentiment: mapSentiment(contact.sentiment),
    influenceLevel: mapInfluenceLevel(contact.influenceLevel),
    reportsToId: contact.reportsToId ?? undefined,
    streetAddress: contact.streetAddress ?? undefined,
    postalCode: contact.postalCode ?? undefined,
    stateRegion: contact.stateRegion ?? undefined,
    countryCode: contact.countryCode ?? undefined,
    continent: contact.continent ?? undefined,
    city: contact.city ?? undefined,
    country: contact.country ?? undefined,
    timezone: contact.timezone ?? undefined,
    isTimezoneOverridden: contact.isTimezoneOverridden ?? false,
    engagementCadence: mapEngagementCadence(contact.engagementCadence),
    backgroundNotes: contact.backgroundNotes ?? undefined,
    preferredLanguage: contact.preferredLanguage ?? undefined,
    EmploymentStatus: (meta.employmentStatus as EmploymentStatus) || "Active",
    CareerHistory: meta.careerHistory,
    CompanyTransfers: meta.companyTransfers,
    IsArchived: contact.status === "archived",
    ContactOwner: mapOwnerPerson(contact.ownerId),
  };
}

export function mapPrismaCompanyToApp(company: PrismaCompanyWithRelations): Company {
  const persistedCode = company.code?.trim() || null;
  const companyId = persistedCode || toCompanyTrackingId(company.id);
  const lookup = {
    Id: stableNumericId(company.id),
    Title: company.name,
  };

  return {
    id: lookup.Id,
    Title: company.name,
    CompanyID: companyId,
    code: persistedCode ?? companyId,
    ParentCompany: company.parentCompanyId
      ? { Id: stableNumericId(company.parentCompanyId), Title: "Parent" }
      : null,
    Domain: company.website?.replace(/^https?:\/\//, "").split("/")[0] ?? "",
    Industry: mapIndustry(company.industry),
    Sectors: normalizeCompanySectors(company.sectors),
    CompanyTypes: mapCompanyTypes(company.types ?? []),
    companyType: company.companyType ?? undefined,
    Status: mapCompanyStatus(company.status, company.types),
    AccountOwner: mapOwnerPerson(company.ownerId),
    Phone: primaryPhone(company.phoneNumbers),
    Email: primaryEmail(company.emails),
    AddressLine1: company.addressLine1 ?? "",
    AddressLine2: company.addressLine2 ?? "",
    PostalCode: company.postalCode ?? "",
    City: company.city ?? "",
    Country: company.country ? { Id: stableNumericId(company.country), Title: company.country } : null,
    organizationNumber: company.organizationNumber ?? null,
    vatNumber: company.vatNumber ?? null,
    stateRegion: company.stateRegion ?? null,
    countryCode: company.countryCode ?? null,
    continent: company.continent ?? null,
    pipelineIds: (company.opportunities ?? []).map((opportunity) => opportunity.id),
    ownedPipelineIds: (company.opportunities ?? []).map((opportunity) => opportunity.id),
    contacts: (company.contacts ?? []).map((contact) => mapPrismaContactToApp(contact, lookup)),
    Notes: undefined,
    Tags: company.types,
  };
}

const STAGE_TO_PIPELINE_STATUS: Record<OpportunityStage, PipelineStatus> = {
  prospecting: "Prospecting",
  qualification: "Prospecting",
  discovery: "Feedstock Analysis",
  proposal: "Contract Negotiation",
  negotiation: "Contract Negotiation",
  commitment: "Won",
  closed_won: "Won",
  closed_lost: "Prospecting",
};

function mapOpportunityStatus(
  stage: OpportunityStage,
  status: PrismaOpportunityStatus,
): PipelineStatus {
  if (status === "closed_won") return "Won";
  if (status === "closed_lost") return "Prospecting";
  if (status === "archived") return "Prospecting";
  return STAGE_TO_PIPELINE_STATUS[stage] ?? "Prospecting";
}

function mapTeam(team: unknown): PipelineTeamMember[] {
  if (!Array.isArray(team)) return [];
  return team
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const row = entry as {
        contactId?: string;
        projectRole?: string;
        companyId?: string;
      };
      if (!row.contactId || !row.projectRole) return null;
      return {
        contactId: toContactTrackingId(row.contactId),
        projectRole: row.projectRole,
        ...(row.companyId?.trim() ? { companyId: row.companyId.trim() } : {}),
      };
    })
    .filter((entry): entry is PipelineTeamMember => Boolean(entry));
}

function mapLinkedCompanyIds(
  team: unknown,
  primaryCompanyId: string | null | undefined,
  primaryCompanyCode?: string | null,
): string[] {
  const ids = new Set<string>();
  if (primaryCompanyId?.trim()) {
    ids.add(primaryCompanyId.trim());
    ids.add(toCompanyTrackingId(primaryCompanyId.trim()));
  }
  if (primaryCompanyCode?.trim()) {
    ids.add(primaryCompanyCode.trim());
  }
  if (Array.isArray(team)) {
    for (const entry of team) {
      if (!entry || typeof entry !== "object") continue;
      const companyId = (entry as { companyId?: unknown }).companyId;
      if (typeof companyId === "string" && companyId.trim()) {
        ids.add(companyId.trim());
      }
    }
  }
  return [...ids];
}

function mapUnderstanding(value: unknown): OpportunityUnderstandingCapture | undefined {
  let parsed: unknown = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return undefined;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const row = parsed as {
    fields?: unknown;
    discoveryNotes?: unknown;
    findings?: unknown;
    queryPack?: unknown;
    updatedAt?: unknown;
  };

  const fields: OpportunityUnderstandingCapture["fields"] = {};
  if (row.fields && typeof row.fields === "object" && !Array.isArray(row.fields)) {
    for (const [key, answer] of Object.entries(row.fields)) {
      if (!isUnderstandingFieldId(key)) continue;
      if (typeof answer !== "string") continue;
      const trimmed = answer.trim();
      if (trimmed) fields[key] = trimmed;
    }
  }

  const discoveryNotes: Record<string, string> = {};
  if (
    row.discoveryNotes &&
    typeof row.discoveryNotes === "object" &&
    !Array.isArray(row.discoveryNotes)
  ) {
    for (const [key, answer] of Object.entries(row.discoveryNotes)) {
      if (typeof answer !== "string") continue;
      const trimmed = answer.trim();
      if (trimmed) discoveryNotes[key] = trimmed;
    }
  }

  const findings = parseSourceFindings(row.findings);
  const queryPack = parseQueryPack(row.queryPack);

  if (
    Object.keys(fields).length === 0 &&
    Object.keys(discoveryNotes).length === 0 &&
    findings.length === 0 &&
    !queryPack &&
    typeof row.updatedAt !== "string"
  ) {
    return undefined;
  }

  return {
    fields,
    discoveryNotes:
      Object.keys(discoveryNotes).length > 0 ? discoveryNotes : undefined,
    findings: findings.length > 0 ? findings : undefined,
    queryPack,
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
  };
}

function inferCompanyRole(name: string): CompanyRole {
  if (/thermal|heat|energy/i.test(name)) return "Infrastructure Partner";
  if (/fiber|feedstock|circular/i.test(name)) return "Technology Buyer";
  return "Technology Buyer";
}

export function mapPrismaOpportunityToPipelineRow(
  opportunity: PrismaOpportunityWithCompany,
): PipelineRow {
  const currency = (opportunity.currency?.toUpperCase() || "EUR") as PipelineCurrency;
  const storedRole = opportunity.companyRole?.trim() as CompanyRole | undefined;
  const companyRole =
    storedRole && COMPANY_ROLES.includes(storedRole)
      ? storedRole
      : inferCompanyRole(opportunity.name);

  return {
    id: opportunity.id,
    code: opportunity.code?.trim() || null,
    assetName: opportunity.name,
    companyRole,
    targetFeedstock: "",
    reactorDesignCapacity: 0,
    currentMilestone: opportunity.nextStep?.trim() || opportunity.stage,
    status: mapOpportunityStatus(opportunity.stage, opportunity.status),
    salesStageId: salesStageFromRegistry(opportunity.stage, opportunity.status),
    salesValue: opportunity.value ?? 0,
    currency,
    probability: opportunity.probability ?? 10,
    expectedCloseDate: opportunity.expectedCloseDate
      ? opportunity.expectedCloseDate.toISOString().slice(0, 10)
      : undefined,
    opportunityOwner: mapOwnerPerson(opportunity.ownerId),
    offeringIds: Array.isArray(opportunity.offeringIds)
      ? opportunity.offeringIds.filter(Boolean)
      : [],
    dealModel: isSalesMotion(opportunity.dealModel) ? opportunity.dealModel : undefined,
    team: mapTeam(opportunity.team),
    linkedCompanyIds: mapLinkedCompanyIds(
      opportunity.team,
      opportunity.companyId ?? opportunity.company?.id,
      opportunity.company?.code,
    ),
    understanding: mapUnderstanding(opportunity.understanding),
    sharepointFolderId: opportunity.sharepointFolderId,
    sharepointFolderUrl: opportunity.sharepointFolderUrl,
    sharepointFolderPath: opportunity.sharepointFolderPath,
    ClientLookup: opportunity.company?.name?.trim() || undefined,
  };
}
