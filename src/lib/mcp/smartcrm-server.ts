/**
 * SmartCRM read-only MCP server factory.
 * Tools expose Opportunity, Contact, and MarketFactRecord — never write.
 * Session actors are scoped by RBAC; bearer token is treated as privileged.
 */

import "server-only";

import {
  McpServer,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  searchKnowledge,
  type KnowledgeVisibilityScope,
} from "@/lib/ai/embeddings";
import { getPrisma } from "@/lib/prisma";
import { readMarketFacts } from "@/lib/market-facts-data";
import { actorCanAccessResource } from "@/lib/security/rbac";
import type { EnterpriseRole } from "@/lib/security/rbac";

function jsonText(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

type McpVisibility = {
  privileged: boolean;
  /** Pinned owner ids for REP session actors. */
  ownerIds: string[] | null;
  knowledge: KnowledgeVisibilityScope;
};

function visibilityFromAuth(authInfo?: AuthInfo | undefined): McpVisibility {
  const via = authInfo?.extra?.via;
  if (via !== "session") {
    // Shared bearer token — service-level access; optional filters still apply.
    return {
      privileged: true,
      ownerIds: null,
      knowledge: { privileged: true },
    };
  }

  const enterpriseRole = authInfo?.extra?.enterpriseRole as
    | EnterpriseRole
    | undefined;
  const privileged =
    enterpriseRole === "ADMIN" || enterpriseRole === "MANAGER";

  const userId =
    typeof authInfo?.clientId === "string" ? authInfo.clientId.trim() : "";
  const numericRaw = authInfo?.extra?.numericId;
  const numericId =
    typeof numericRaw === "number"
      ? numericRaw
      : typeof numericRaw === "string" && numericRaw.trim()
        ? Number(numericRaw)
        : null;

  const ownerIds = privileged
    ? null
    : [
        ...(userId ? [userId] : []),
        ...(numericId != null && Number.isFinite(numericId)
          ? [String(numericId)]
          : []),
      ];

  return {
    privileged,
    ownerIds,
    knowledge: {
      privileged,
      ownerIds: ownerIds ?? undefined,
    },
  };
}

/** Resolve list owner filter: REPs are pinned; privileged may honour client ownerId. */
function resolveListOwnerFilter(
  visibility: McpVisibility,
  clientOwnerId?: string | null,
): { ownerId?: string; OR?: Array<{ ownerId: string }> } | Record<string, never> {
  const client = clientOwnerId?.trim() || "";
  if (visibility.privileged) {
    return client ? { ownerId: client } : {};
  }
  if (!visibility.ownerIds?.length) {
    // Match nothing rather than leaking all rows.
    return { ownerId: "__no_owner_scope__" };
  }
  if (visibility.ownerIds.length === 1) {
    return { ownerId: visibility.ownerIds[0] };
  }
  return { OR: visibility.ownerIds.map((ownerId) => ({ ownerId })) };
}

function actorIdentity(authInfo?: AuthInfo) {
  const roleRaw = authInfo?.extra?.role;
  return {
    userId: typeof authInfo?.clientId === "string" ? authInfo.clientId : "",
    numericId:
      typeof authInfo?.extra?.numericId === "number"
        ? authInfo.extra.numericId
        : null,
    role: (typeof roleRaw === "string" ? roleRaw : "engineer") as
      | "superuser"
      | "admin"
      | "commercial"
      | "engineer"
      | "client_lead",
    enterpriseRole:
      (authInfo?.extra?.enterpriseRole as EnterpriseRole | undefined) ?? "REP",
  };
}

export function createSmartcrmMcpServer(authInfo?: AuthInfo | undefined): McpServer {
  const visibility = visibilityFromAuth(authInfo);
  const actor = actorIdentity(authInfo);

  const server = new McpServer({
    name: "smartcrm",
    version: "0.1.0",
  });

  server.registerTool(
    "list_opportunities",
    {
      description:
        "Read-only list of Opportunities (canonical deal entity). Never invents rows. Scoped to the authenticated actor; optional ownerId/companyId filters.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional(),
        companyId: z.string().trim().optional(),
        ownerId: z.string().trim().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, companyId, ownerId, limit }) => {
      const prisma = getPrisma();
      const q = query?.trim();
      const ownerFilter = resolveListOwnerFilter(visibility, ownerId);
      const rows = await prisma.opportunity.findMany({
        where: {
          AND: [
            ...(companyId ? [{ companyId }] : []),
            ...(Object.keys(ownerFilter).length > 0 ? [ownerFilter] : []),
            ...(q
              ? [
                  {
                    OR: [
                      { name: { contains: q, mode: "insensitive" as const } },
                      { code: { contains: q, mode: "insensitive" as const } },
                      {
                        description: {
                          contains: q,
                          mode: "insensitive" as const,
                        },
                      },
                    ],
                  },
                ]
              : []),
          ],
        },
        select: {
          id: true,
          code: true,
          name: true,
          companyId: true,
          ownerId: true,
          stage: true,
          status: true,
          value: true,
          currency: true,
          probability: true,
          expectedCloseDate: true,
          nextStep: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: limit,
      });
      return jsonText({ count: rows.length, opportunities: rows });
    },
  );

  server.registerTool(
    "get_opportunity",
    {
      description: "Read-only Opportunity by id (canonical deal entity). Enforces actor ownership.",
      inputSchema: z.object({
        id: z.string().trim().min(1),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ id }) => {
      const row = await getPrisma().opportunity.findUnique({
        where: { id },
        select: {
          id: true,
          code: true,
          name: true,
          companyId: true,
          ownerId: true,
          stage: true,
          status: true,
          value: true,
          currency: true,
          probability: true,
          expectedCloseDate: true,
          description: true,
          nextStep: true,
          companyRole: true,
          dealModel: true,
          team: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      if (
        !row ||
        (!visibility.privileged &&
          !actorCanAccessResource(actor, row.ownerId))
      ) {
        return {
          content: [{ type: "text" as const, text: `Opportunity not found: ${id}` }],
          isError: true,
        };
      }
      return jsonText(row);
    },
  );

  server.registerTool(
    "list_contacts",
    {
      description:
        "Read-only list of Contacts from the Contact Registry. Scoped to the authenticated actor; optional ownerId/companyId filters.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional(),
        companyId: z.string().trim().optional(),
        ownerId: z.string().trim().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, companyId, ownerId, limit }) => {
      const prisma = getPrisma();
      const q = query?.trim();
      const ownerFilter = resolveListOwnerFilter(visibility, ownerId);
      const rows = await prisma.contact.findMany({
        where: {
          AND: [
            ...(companyId ? [{ companyId }] : []),
            ...(Object.keys(ownerFilter).length > 0 ? [ownerFilter] : []),
            ...(q
              ? [
                  {
                    OR: [
                      { fullName: { contains: q, mode: "insensitive" as const } },
                      { firstName: { contains: q, mode: "insensitive" as const } },
                      { lastName: { contains: q, mode: "insensitive" as const } },
                      {
                        primaryEmail: {
                          contains: q,
                          mode: "insensitive" as const,
                        },
                      },
                      { jobTitle: { contains: q, mode: "insensitive" as const } },
                    ],
                  },
                ]
              : []),
          ],
        },
        select: {
          id: true,
          fullName: true,
          firstName: true,
          lastName: true,
          jobTitle: true,
          primaryEmail: true,
          companyId: true,
          ownerId: true,
          status: true,
          city: true,
          country: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: limit,
      });
      return jsonText({ count: rows.length, contacts: rows });
    },
  );

  server.registerTool(
    "get_contact",
    {
      description: "Read-only Contact by id from the Contact Registry. Enforces actor ownership.",
      inputSchema: z.object({
        id: z.string().trim().min(1),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ id }) => {
      const row = await getPrisma().contact.findUnique({
        where: { id },
        select: {
          id: true,
          fullName: true,
          firstName: true,
          lastName: true,
          jobTitle: true,
          primaryEmail: true,
          emails: true,
          phoneNumbers: true,
          companyId: true,
          ownerId: true,
          status: true,
          city: true,
          country: true,
          linkedInUrl: true,
          buyingRole: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      if (
        !row ||
        (!visibility.privileged &&
          !actorCanAccessResource(actor, row.ownerId))
      ) {
        return {
          content: [{ type: "text" as const, text: `Contact not found: ${id}` }],
          isError: true,
        };
      }
      return jsonText(row);
    },
  );

  server.registerTool(
    "list_market_facts",
    {
      description:
        "Read-only MarketFactRecord (+ catalog) intelligence. Includes inbox (unconfirmed) rows.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional(),
        placeId: z
          .enum(["europe", "nordics", "denmark", "sweden", "norway"])
          .optional(),
        decision: z.enum(["confirmed", "dismissed", "pending"]).optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, placeId, decision, limit }) => {
      const q = query?.trim().toLowerCase();
      let facts = await readMarketFacts();
      if (placeId) facts = facts.filter((fact) => fact.placeId === placeId);
      if (decision === "pending") {
        facts = facts.filter((fact) => !fact.decision);
      } else if (decision) {
        facts = facts.filter((fact) => fact.decision === decision);
      }
      if (q) {
        facts = facts.filter((fact) => {
          const hay = [
            fact.title,
            fact.statement,
            fact.offerLine,
            fact.source,
            ...(fact.subjects ?? []),
          ]
            .join(" ")
            .toLowerCase();
          return hay.includes(q);
        });
      }
      const sliced = facts.slice(0, limit).map((fact) => ({
        id: fact.id,
        title: fact.title,
        placeId: fact.placeId,
        placeLabel: fact.placeLabel,
        statement: fact.statement,
        offerLine: fact.offerLine,
        source: fact.source,
        sourceUrl: fact.sourceUrl ?? null,
        originKind: fact.originKind ?? null,
        decision: fact.decision ?? null,
        asOf: fact.asOf,
        isCustom: fact.isCustom ?? false,
      }));
      return jsonText({ count: sliced.length, marketFacts: sliced });
    },
  );

  server.registerTool(
    "get_market_fact",
    {
      description: "Read-only MarketFactRecord (or catalog fact) by id.",
      inputSchema: z.object({
        id: z.string().trim().min(1),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ id }) => {
      const facts = await readMarketFacts();
      const fact = facts.find((row) => row.id === id);
      if (!fact) {
        return {
          content: [{ type: "text" as const, text: `Market fact not found: ${id}` }],
          isError: true,
        };
      }
      return jsonText(fact);
    },
  );

  server.registerTool(
    "search_knowledge",
    {
      description:
        "Read-only semantic search over KnowledgeEmbedding (proposals / market facts). Falls back to keyword search when OPENAI_API_KEY is missing. Scoped to the authenticated actor; optional opportunityId/companyId filters. Never mutates registries.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(500),
        limit: z.number().int().min(1).max(50).default(8),
        opportunityId: z.string().trim().min(1).optional(),
        companyId: z.string().trim().min(1).optional(),
        kind: z
          .enum([
            "knowledge_proposal",
            "market_fact",
            "opportunity_insight",
            "document_chunk",
          ])
          .optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, limit, opportunityId, companyId, kind }) => {
      const result = await searchKnowledge({
        query,
        limit,
        opportunityId,
        companyId,
        kind,
        visibility: visibility.knowledge,
      });
      return jsonText({
        mode: result.mode,
        count: result.items.length,
        items: result.items.map((item) => ({
          id: item.id,
          kind: item.kind,
          sourceId: item.sourceId,
          opportunityId: item.opportunityId,
          companyId: item.companyId,
          content: item.content,
          similarity: item.similarity,
          createdAt: item.createdAt.toISOString(),
        })),
      });
    },
  );

  return server;
}
