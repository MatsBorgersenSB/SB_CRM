/**
 * SmartCRM read-only MCP server factory.
 * Tools expose Opportunity, Contact, and MarketFactRecord — never write.
 */

import "server-only";

import {
  McpServer,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import { searchKnowledge } from "@/lib/ai/embeddings";
import { getPrisma } from "@/lib/prisma";
import { readMarketFacts } from "@/lib/market-facts-data";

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

export function createSmartcrmMcpServer(_authInfo?: AuthInfo | undefined): McpServer {
  const server = new McpServer({
    name: "smartcrm",
    version: "0.1.0",
  });

  server.registerTool(
    "list_opportunities",
    {
      description:
        "Read-only list of Opportunities (canonical deal entity). Never invents rows.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional(),
        companyId: z.string().trim().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, companyId, limit }) => {
      const prisma = getPrisma();
      const q = query?.trim();
      const rows = await prisma.opportunity.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: "insensitive" } },
                  { code: { contains: q, mode: "insensitive" } },
                  { description: { contains: q, mode: "insensitive" } },
                ],
              }
            : {}),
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
      description: "Read-only Opportunity by id (canonical deal entity).",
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
      if (!row) {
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
      description: "Read-only list of Contacts from the Contact Registry.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional(),
        companyId: z.string().trim().optional(),
        limit: z.number().int().min(1).max(50).default(20),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, companyId, limit }) => {
      const prisma = getPrisma();
      const q = query?.trim();
      const rows = await prisma.contact.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          ...(q
            ? {
                OR: [
                  { fullName: { contains: q, mode: "insensitive" } },
                  { firstName: { contains: q, mode: "insensitive" } },
                  { lastName: { contains: q, mode: "insensitive" } },
                  { primaryEmail: { contains: q, mode: "insensitive" } },
                  { jobTitle: { contains: q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          fullName: true,
          firstName: true,
          lastName: true,
          jobTitle: true,
          primaryEmail: true,
          companyId: true,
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
      description: "Read-only Contact by id from the Contact Registry.",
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
          status: true,
          city: true,
          country: true,
          linkedInUrl: true,
          buyingRole: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      if (!row) {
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
        "Read-only semantic search over KnowledgeEmbedding (proposals / market facts). Falls back to keyword search when OPENAI_API_KEY is missing. Never mutates registries.",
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
