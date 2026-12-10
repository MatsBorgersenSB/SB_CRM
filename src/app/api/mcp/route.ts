import { createMcpHandler } from "@modelcontextprotocol/server";

import { authorizeMcpRequest } from "@/lib/mcp/authorize";
import { createSmartcrmMcpServer } from "@/lib/mcp/smartcrm-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Stateless Streamable HTTP MCP endpoint.
 * Auth: Auth.js / Entra session cookie, or Bearer MCP_API_TOKEN.
 * Tools are read-only (Opportunity, Contact, MarketFactRecord, search_knowledge).
 */
const mcp = createMcpHandler(
  ({ authInfo }) => createSmartcrmMcpServer(authInfo),
  {
    // Stateless per-request instances (scales on Vercel / serverless).
    legacy: "stateless",
  },
);

async function handler(request: Request): Promise<Response> {
  const auth = await authorizeMcpRequest(request);
  if (auth instanceof Response) return auth;
  // Do not pass Next.js route context as the second arg — SDK reads it as options.
  return mcp.fetch(request, { authInfo: auth });
}

export { handler as GET, handler as POST, handler as DELETE };
