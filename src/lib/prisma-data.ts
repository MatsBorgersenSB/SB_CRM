import "server-only";

import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { Activity } from "@/types/activity";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Project } from "@/types/project";
import { filterActivitiesToLiveEntities } from "@/lib/activity-utils";
import { isPrismaConnectionError, withPrismaRetry } from "@/lib/prisma";
import { classifyByFileName } from "@/lib/mock-ai-parser";
import { parseSmartDocIdentityFromFileName } from "@/lib/smartdoc-identity";
import {
  mapPrismaCompanyToApp,
  mapPrismaOpportunityToPipelineRow,
  stableNumericId,
  toCompanyTrackingId,
} from "@/lib/prisma-mappers";
import type {
  GrowthCorrespondenceSnippet,
  GrowthDealRecord,
} from "@/types/growth-super-skills";
import type { SmartDocLibraryRecord } from "@/types/smartdoc-library";
import { normalizeSmartDocCategory } from "@/types/smartdoc-library";
import { emptyAnalytics, type AnalyticsDb } from "@/lib/analytics-data";
import { emptyInventory, type InventoryDb } from "@/lib/inventory-data";
import { shouldFallbackToJsonPortfolio } from "@/lib/prisma-data-mode";
import { isPrismaActivityStore, listActivities as readStoredActivities } from "@/lib/activity-store";
import { readMarketFacts } from "@/lib/market-facts-data";
import type { ResolvedMarketFact } from "@/lib/market-facts";
import {
  readAnalytics as readJsonAnalytics,
  readCommercialPackages as readJsonCommercialPackages,
  readCompanies as readJsonCompanies,
  readInventory as readJsonInventory,
  readOutlookEvidence as readJsonOutlookEvidence,
  readPipelines as readJsonPipelines,
  readResearchReports as readJsonResearchReports,
} from "@/lib/pipeline-db";
import { readProjects } from "@/lib/project-db";
import { parseCompanyDocumentKnowledgeState } from "@/lib/company-document-knowledge";
import {
  prismaLiveCompanyWhere,
  prismaLiveContactWhere,
  prismaLiveOpportunityWhere,
} from "@/lib/demo-seed-markers";

export type LivePortfolio = {
  companies: Company[];
  pipelines: PipelineRow[];
  source: "prisma" | "json";
};

export type LiveFocusContext = {
  companies: Company[];
  pipelines: PipelineRow[];
  activities: Activity[];
  commercialPackages: CommercialPackage[];
  projects: Project[];
  source: "prisma" | "json";
};

/** Contact fields required to map a relationship card / dashboard row and the 360 edit form. */
export const CONTACT_LIST_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  fullName: true,
  jobTitle: true,
  emails: true,
  phoneNumbers: true,
  status: true,
  linkedInUrl: true,
  buyingRole: true,
  sentiment: true,
  influenceLevel: true,
  reportsToId: true,
  streetAddress: true,
  postalCode: true,
  stateRegion: true,
  countryCode: true,
  continent: true,
  city: true,
  country: true,
  timezone: true,
  isTimezoneOverridden: true,
  engagementCadence: true,
  backgroundNotes: true,
  preferredLanguage: true,
  personalNotes: true,
  ownerId: true,
} as const;

/** Opportunity fields for pipeline rows — include understanding so captured answers are never dropped. */
export const OPPORTUNITY_LIST_SELECT = {
  id: true,
  code: true,
  name: true,
  currency: true,
  companyRole: true,
  nextStep: true,
  stage: true,
  status: true,
  value: true,
  probability: true,
  expectedCloseDate: true,
  ownerId: true,
  offeringIds: true,
  dealModel: true,
  team: true,
  understanding: true,
  sharepointFolderId: true,
  sharepointFolderUrl: true,
  sharepointFolderPath: true,
  company: { select: { id: true, name: true, code: true } },
} as const;

/** Growth skills need understanding, description, and closed outcomes. */
export const GROWTH_OPPORTUNITY_SELECT = {
  ...OPPORTUNITY_LIST_SELECT,
  understanding: true,
  description: true,
  updatedAt: true,
} as const;

export type LiveGrowthContext = LivePortfolio & {
  activities: Activity[];
  growthDeals: GrowthDealRecord[];
  correspondence: GrowthCorrespondenceSnippet[];
  findingsByCompanyId: Record<string, import("@/lib/source-findings").SourceFinding[]>;
  marketFacts: ResolvedMarketFact[];
};

export { shouldFallbackToJsonPortfolio } from "@/lib/prisma-data-mode";

/**
 * Load Companies (with Contacts) and Opportunities from PostgreSQL via Prisma.
 * Falls back to the local JSON store if Prisma is unavailable — except in live production.
 */
export async function readLivePortfolio(): Promise<LivePortfolio> {
  try {
    const [companies, opportunities] = await withPrismaRetry((prisma) =>
      Promise.all([
        prisma.company.findMany({
          where: { status: "active", AND: prismaLiveCompanyWhere.AND },
          select: {
            id: true,
            code: true,
            name: true,
            alternativeNames: true,
            organizationNumber: true,
            vatNumber: true,
            website: true,
            industry: true,
            sectors: true,
            size: true,
            types: true,
            companyType: true,
            status: true,
            ownerId: true,
            parentCompanyId: true,
            addressLine1: true,
            addressLine2: true,
            postalCode: true,
            city: true,
            stateRegion: true,
            country: true,
            countryCode: true,
            continent: true,
            emails: true,
            phoneNumbers: true,
            createdAt: true,
            updatedAt: true,
            contacts: {
              where: {
                status: "active",
                AND: prismaLiveContactWhere.AND,
              },
              select: CONTACT_LIST_SELECT,
            },
            opportunities: { select: { id: true } },
          },
          orderBy: { name: "asc" },
        }),
        prisma.opportunity.findMany({
          where: {
            status: { in: ["open", "on_hold"] },
            AND: prismaLiveOpportunityWhere.AND,
          },
          select: OPPORTUNITY_LIST_SELECT,
          orderBy: { updatedAt: "desc" },
        }),
      ]),
    );

    if (companies.length === 0 && opportunities.length === 0) {
      if (!shouldFallbackToJsonPortfolio()) {
        console.warn(
          "[prisma-data] Prisma registry empty in production — returning empty portfolio (no JSON fallback)",
        );
        return { companies: [], pipelines: [], source: "prisma" };
      }

      const [jsonCompanies, jsonPipelines] = await Promise.all([
        readJsonCompanies(),
        readJsonPipelines(),
      ]);
      console.warn(
        "[prisma-data] Prisma registry empty; using JSON portfolio fallback",
      );
      return { companies: jsonCompanies, pipelines: jsonPipelines, source: "json" };
    }

    const mappedPipelines = opportunities.map(mapPrismaOpportunityToPipelineRow);
    const { getLinkedPipelines } = await import("@/lib/company-utils");
    const mappedCompanies = companies.map((row) => {
      const appCompany = mapPrismaCompanyToApp(row);
      const linked = getLinkedPipelines(appCompany, mappedPipelines);
      if (linked.length === 0) return appCompany;
      const mergedIds = [
        ...new Set([...appCompany.pipelineIds, ...linked.map((deal) => deal.id)]),
      ];
      return mergedIds.length === appCompany.pipelineIds.length
        ? appCompany
        : { ...appCompany, pipelineIds: mergedIds };
    });

    let companiesWithOwners = mappedCompanies;
    try {
      const { enrichCompaniesOwners } = await import("@/lib/company-owner-server");
      companiesWithOwners = await enrichCompaniesOwners(mappedCompanies);
    } catch {
      companiesWithOwners = mappedCompanies;
    }

    return {
      companies: companiesWithOwners,
      pipelines: mappedPipelines,
      source: "prisma",
    };
  } catch (error) {
    const hint = isPrismaConnectionError(error)
      ? " (DB connection closed — ensure `npx prisma dev` is running, then refresh)"
      : "";

    if (!shouldFallbackToJsonPortfolio()) {
      console.error(
        `[prisma-data] Prisma query failed in production — not using JSON seed${hint}:`,
        error instanceof Error ? error.message : error,
      );
      throw error;
    }

    console.error(
      `[prisma-data] Falling back to JSON portfolio${hint}:`,
      error instanceof Error ? error.message : error,
    );
    const [companies, pipelines] = await Promise.all([
      readJsonCompanies(),
      readJsonPipelines(),
    ]);
    return { companies, pipelines, source: "json" };
  }
}

export async function readLiveCompanies(): Promise<Company[]> {
  const portfolio = await readLivePortfolio();
  return portfolio.companies;
}

export async function readLivePipelines(): Promise<PipelineRow[]> {
  const portfolio = await readLivePortfolio();
  return portfolio.pipelines;
}

function toGrowthDeal(
  row: Parameters<typeof mapPrismaOpportunityToPipelineRow>[0] & {
    status: GrowthDealRecord["registryStatus"];
    description?: string | null;
    updatedAt?: Date;
  },
): GrowthDealRecord {
  return {
    ...mapPrismaOpportunityToPipelineRow(row),
    registryStatus: row.status,
    description: row.description ?? null,
    updatedAt: row.updatedAt?.toISOString(),
  };
}

/**
 * Growth operating loop + super skills: live companies, open and closed deals
 * with understanding fields, recent opportunity mail, and live activities.
 */
export async function readLiveGrowthContext(): Promise<LiveGrowthContext> {
  const [portfolio, activities, marketFacts] = await Promise.all([
    readLivePortfolio(),
    readLiveActivities().catch(() => [] as Activity[]),
    readMarketFacts().catch(() => [] as ResolvedMarketFact[]),
  ]);
  const recentActivities = activities.slice(0, 200);

  if (portfolio.source === "json") {
    return {
      ...portfolio,
      activities: recentActivities,
      growthDeals: portfolio.pipelines,
      correspondence: [],
      findingsByCompanyId: {},
      marketFacts,
    };
  }

  try {
    const [growthRows, emails, knowledgeRows] = await withPrismaRetry((prisma) =>
      Promise.all([
        prisma.opportunity.findMany({
          where: {
            status: { in: ["open", "on_hold", "closed_won", "closed_lost"] },
            AND: prismaLiveOpportunityWhere.AND,
          },
          select: GROWTH_OPPORTUNITY_SELECT,
          orderBy: { updatedAt: "desc" },
        }),
        prisma.emailMessageRecord.findMany({
          where: { isDeletedInSource: false, opportunityId: { not: null } },
          select: {
            opportunityId: true,
            subject: true,
            bodyPreview: true,
            sentAt: true,
          },
          orderBy: { sentAt: "desc" },
          take: 100,
        }),
        prisma.company.findMany({
          where: { status: "active", AND: prismaLiveCompanyWhere.AND },
          select: { code: true, documentKnowledge: true },
        }),
      ]),
    );

    const growthDeals = growthRows.map((row) => toGrowthDeal(row));
    const openDeals = growthDeals.filter(
      (deal) => deal.registryStatus === "open" || deal.registryStatus === "on_hold",
    );

    const findingsByCompanyId: LiveGrowthContext["findingsByCompanyId"] = {};
    for (const row of knowledgeRows) {
      const code = row.code?.trim();
      if (!code) continue;
      const findings = parseCompanyDocumentKnowledgeState(row.documentKnowledge).findings ?? [];
      if (findings.length > 0) findingsByCompanyId[code] = findings;
    }
    for (const company of portfolio.companies) {
      const fromCode = company.code?.trim()
        ? findingsByCompanyId[company.code.trim()]
        : undefined;
      if (fromCode && company.CompanyID && !findingsByCompanyId[company.CompanyID]) {
        findingsByCompanyId[company.CompanyID] = fromCode;
      }
    }

    return {
      companies: portfolio.companies,
      pipelines: openDeals.length > 0 ? openDeals : portfolio.pipelines,
      source: "prisma",
      activities: recentActivities,
      growthDeals,
      correspondence: emails.map((row) => ({
        opportunityId: row.opportunityId,
        subject: row.subject,
        bodyPreview: row.bodyPreview,
        sentAt: row.sentAt.toISOString(),
      })),
      findingsByCompanyId,
      marketFacts,
    };
  } catch (error) {
    console.warn(
      "[prisma-data] Growth extras unavailable; skills will run on open pipeline rows only:",
      error instanceof Error ? error.message : error,
    );
    return {
      ...portfolio,
      activities: recentActivities,
      growthDeals: portfolio.pipelines,
      correspondence: [],
      findingsByCompanyId: {},
      marketFacts,
    };
  }
}

function displayNameFromFile(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").trim() || fileName;
}

/**
 * Live SmartDocs from Prisma DocumentRecord.
 * JSON seed library (Nordic Polymers Thermal Recovery…) is local/CI only.
 */
export async function readLiveSmartDocsLibrary(): Promise<SmartDocLibraryRecord[]> {
  try {
    const records = await withPrismaRetry((prisma) =>
      prisma.documentRecord.findMany({
        include: {
          company: { select: { id: true, name: true, code: true } },
          opportunity: {
            select: {
              id: true,
              name: true,
              code: true,
              company: { select: { id: true, name: true, code: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
    );

    if (records.length === 0) {
      if (!shouldFallbackToJsonPortfolio()) return [];
      const { readSmartDocsLibrary } = await import("@/lib/pipeline-db");
      return readSmartDocsLibrary();
    }

    const projects = await readProjects().catch(() => [] as Project[]);
    const projectNameById = new Map(
      projects.map((project) => [project.id.trim().toUpperCase(), project.name]),
    );

    return records.map((row) => {
      const owner = row.company ?? row.opportunity?.company ?? null;
      const classified = classifyByFileName(row.name);
      const identity = parseSmartDocIdentityFromFileName(row.name);
      const companyId = owner
        ? owner.code?.trim() || toCompanyTrackingId(owner.id)
        : undefined;
      const projectOwned = identity?.ownership === "project";
      const companyOwned = !projectOwned && !row.opportunityId && Boolean(row.companyId);
      const projectCode = identity?.ownerCode ?? "";

      return {
        id: stableNumericId(row.id),
        SmartDocID: identity?.documentId ?? row.id,
        DealId: projectOwned ? null : row.opportunityId,
        OwnerCompanyId: companyId,
        Ownership: projectOwned
          ? "project"
          : row.opportunityId
            ? "opportunity"
            : companyOwned
              ? "company"
              : undefined,
        PlNumber:
          identity?.ownerCode ||
          row.opportunity?.code?.trim() ||
          owner?.code?.trim() ||
          companyId ||
          "",
        ClientName: owner?.name ?? "",
        DealName: projectOwned
          ? projectNameById.get(projectCode) ?? projectCode
          : row.opportunity?.name ?? "",
        CommercialStage: "",
        CreatedAt: row.createdAt.toISOString(),
        DocCategory: normalizeSmartDocCategory(classified.DocCategory),
        DocType: classified.DocType,
        DocumentName: displayNameFromFile(row.name),
        Revision: "01",
        FileLeafRef: row.name,
        Origin: classified.Origin,
        Counterparty: classified.Counterparty,
        SharePointWebUrl: row.sharepointWebUrl ?? undefined,
        LinkedDealId: projectOwned
          ? null
          : companyOwned
            ? row.linkedOpportunityId ?? null
            : row.opportunityId,
        LinkedProjectId: projectOwned
          ? projectCode || null
          : row.linkedProjectId ?? null,
      } satisfies SmartDocLibraryRecord;
    });
  } catch (error) {
    if (!shouldFallbackToJsonPortfolio()) {
      console.error(
        "[prisma-data] SmartDocs query failed in production — not using JSON seed:",
        error instanceof Error ? error.message : error,
      );
      throw error;
    }
    const { readSmartDocsLibrary } = await import("@/lib/pipeline-db");
    return readSmartDocsLibrary();
  }
}

/** Activities from the single store (Prisma; JSON locally) — pruned to live entities. */
export async function readLiveActivities() {
  const activities = await readStoredActivities();

  const [portfolio, projects] = await Promise.all([
    readLivePortfolio(),
    readProjects().catch(() => [] as Project[]),
  ]);
  // Pure local seed (no registry): companies and activities come from the same JSON, keep both.
  // As soon as the registry is real — even in local dev — seed activities must not leak in.
  if (portfolio.source === "json") return activities;
  return filterActivitiesToLiveEntities(activities, {
    companies: portfolio.companies,
    pipelines: portfolio.pipelines,
    projectIds: new Set(projects.map((project) => project.id)),
    dropUnlinked: !isPrismaActivityStore(),
  });
}

export async function getLiveActivityById(activityId: string) {
  const activities = await readLiveActivities();
  return activities.find(
    (activity) =>
      activity.ActivityID === activityId || String(activity.id) === activityId,
  );
}

export async function readLiveCommercialPackages() {
  try {
    const { listCommercialPackages } = await import("@/lib/commercial-packages-db");
    const fromPrisma = await listCommercialPackages();
    if (fromPrisma.length > 0) {
      const portfolio = await readLivePortfolio();
      if (portfolio.source === "json") return fromPrisma;
      const dealIds = new Set(portfolio.pipelines.map((pipeline) => pipeline.id));
      return fromPrisma.filter((pkg) => dealIds.has(pkg.DealId));
    }
  } catch {
    // Fall through to JSON only when Prisma is empty/unavailable in non-prod.
  }

  if (!shouldFallbackToJsonPortfolio()) return [];

  const packages = await readJsonCommercialPackages();
  const portfolio = await readLivePortfolio();
  if (portfolio.source === "json") return packages;
  const dealIds = new Set(portfolio.pipelines.map((pipeline) => pipeline.id));
  return packages.filter((pkg) => dealIds.has(pkg.DealId));
}

export async function readLiveOutlookEvidence() {
  // Reality First: the JSON evidence is a seeded simulation of a connected mailbox.
  // Against the live database, real mail lives in EmailMessageRecord (see company-correspondence-data).
  // Letting the seed through produced fictional "Outlook activity found" for live companies whose
  // codes happened to collide with seed ids.
  if (!shouldFallbackToJsonPortfolio()) return [];
  return readJsonOutlookEvidence();
}

export async function readLiveInventory(): Promise<InventoryDb> {
  try {
    const { readRawMaterialInventory } = await import("@/lib/raw-materials-db");
    const fromPrisma = await readRawMaterialInventory();
    if (fromPrisma.ledger.length > 0) return fromPrisma;
  } catch {
    // Fall through to empty / JSON seed only when Prisma is empty/unavailable.
  }

  if (!shouldFallbackToJsonPortfolio()) return emptyInventory;
  return readJsonInventory();
}

export async function readLiveAnalytics(): Promise<AnalyticsDb> {
  if (!shouldFallbackToJsonPortfolio()) return emptyAnalytics;
  return readJsonAnalytics();
}

export async function readLiveResearchReports() {
  if (!shouldFallbackToJsonPortfolio()) return [];
  return readJsonResearchReports();
}

export async function readLiveSmartDocsForDeal(dealId: string) {
  const library = await readLiveSmartDocsLibrary();
  const key = dealId.trim().toLowerCase();
  return library.filter((record) => {
    if (record.DealId?.toLowerCase() === key) return true;
    if (record.LinkedDealId?.toLowerCase() === key) return true;
    if (record.PlNumber?.toLowerCase() === key && record.Ownership !== "company") {
      return true;
    }
    return false;
  });
}

export async function readLiveSmartDocsForCompany(companyId: string) {
  const [library, companies] = await Promise.all([
    readLiveSmartDocsLibrary(),
    readLiveCompanies(),
  ]);
  const key = companyId.trim().toLowerCase();
  const company = companies.find(
    (row) =>
      row.CompanyID.trim().toLowerCase() === key ||
      row.code?.trim().toLowerCase() === key ||
      String(row.id) === companyId.trim(),
  );
  const pipelineIds = new Set(
    (company?.pipelineIds ?? []).map((id) => id.trim().toLowerCase()),
  );

  return library.filter((record) => {
    if (record.Ownership === "project" || record.LinkedProjectId) return false;
    if (record.OwnerCompanyId?.trim().toLowerCase() === key) return true;
    if (
      company?.CompanyID &&
      record.OwnerCompanyId?.trim().toLowerCase() ===
        company.CompanyID.trim().toLowerCase()
    ) {
      return true;
    }
    if (company?.code && record.PlNumber?.toUpperCase() === company.code.toUpperCase()) {
      return true;
    }
    if (record.DealId && pipelineIds.has(record.DealId.trim().toLowerCase())) {
      return true;
    }
    return false;
  });
}

export async function readLiveSmartDocsForProject(projectId: string) {
  const library = await readLiveSmartDocsLibrary();
  const key = projectId.trim().toLowerCase();
  return library.filter((record) => {
    if (record.LinkedProjectId?.trim().toLowerCase() === key) return true;
    if (
      record.Ownership === "project" &&
      record.PlNumber?.trim().toLowerCase() === key
    ) {
      return true;
    }
    return false;
  });
}

/**
 * Focus / My Attention context — live companies & opportunities, with
 * activities and commercial packages pruned to entities that still exist.
 * Reality First: seed/orphan Nordic-style rows never reach the queue.
 */
export async function readLiveFocusContext(): Promise<LiveFocusContext> {
  const [portfolio, activities, commercialPackages, projects] = await Promise.all([
    readLivePortfolio(),
    readStoredActivities(),
    readJsonCommercialPackages(),
    readProjects().catch((error) => {
      console.warn(
        "[prisma-data] Could not load projects for Focus scope:",
        error instanceof Error ? error.message : error,
      );
      return [] as Project[];
    }),
  ]);

  const projectIds = new Set(projects.map((project) => project.id));
  const dealIds = new Set(portfolio.pipelines.map((pipeline) => pipeline.id));

  return {
    companies: portfolio.companies,
    pipelines: portfolio.pipelines,
    activities: filterActivitiesToLiveEntities(activities, {
      companies: portfolio.companies,
      pipelines: portfolio.pipelines,
      projectIds,
      dropUnlinked: !isPrismaActivityStore(),
    }),
    commercialPackages: commercialPackages.filter((pkg) => dealIds.has(pkg.DealId)),
    projects,
    source: portfolio.source,
  };
}

export {
  readMeetingsForOpportunity,
  resolveOpportunityId,
} from "@/lib/meeting-intelligence-data";

export {
  readEmailsForOpportunity,
  buildEmailThreadSummary,
  markEmailDeletedInSource,
  purgeEmailFromSmartCrm,
} from "@/lib/email-intelligence-data";
