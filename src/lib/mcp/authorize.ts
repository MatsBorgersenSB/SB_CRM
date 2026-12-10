/**
 * MCP endpoint auth: Auth.js / Entra session cookie OR shared bearer token.
 */

import "server-only";

import { timingSafeEqual } from "node:crypto";

import type { AuthInfo } from "@modelcontextprotocol/server";

import { getOptionalSessionActor } from "@/lib/security/session-actor";

function secretsEqual(provided: string, secret: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.byteLength !== b.byteLength) return false;
  return timingSafeEqual(a, b);
}

function bearerFromRequest(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header?.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function unauthorizedResponse(): Response {
  return Response.json(
    { error: "Unauthorized" },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": 'Bearer realm="smartcrm-mcp"',
      },
    },
  );
}

/**
 * Returns AuthInfo on success, or a Response (401) on failure.
 * Prefer session when present; otherwise accept MCP_API_TOKEN bearer.
 * Missing MCP_API_TOKEN is reported as 401 Unauthorized (no config leak).
 */
export async function authorizeMcpRequest(
  request: Request,
): Promise<AuthInfo | Response> {
  const actor = await getOptionalSessionActor();
  if (actor) {
    return {
      token: `session:${actor.userId}`,
      clientId: actor.userId,
      scopes: ["smartcrm:read"],
      expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
      extra: {
        email: actor.email,
        role: actor.role,
        enterpriseRole: actor.enterpriseRole,
        numericId: actor.numericId,
        via: "session",
      },
    };
  }

  const secret = process.env.MCP_API_TOKEN?.trim();
  const bearer = bearerFromRequest(request);

  if (!secret || !bearer || !secretsEqual(bearer, secret)) {
    return unauthorizedResponse();
  }

  return {
    token: bearer,
    clientId: "mcp-bearer",
    scopes: ["smartcrm:read"],
    expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
    extra: { via: "bearer", privileged: true },
  };
}
