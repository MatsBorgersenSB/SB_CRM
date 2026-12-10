import {
  getActiveM365AccessToken,
  getAllActiveM365AccessTokens,
  type ActiveM365AccessTokenCandidate,
} from "@/lib/m365-client";
import { getOptionalSessionActor } from "@/lib/security/session-actor";

const SHAREPOINT_REQUIRED_ANY_SCOPES = ["Sites.ReadWrite.All", "Files.ReadWrite.All"];

export class GraphAccessTokenError extends Error {
  readonly code = "M365_RECONNECT_REQUIRED" as const;

  constructor(message?: string) {
    super(
      message ??
        "Microsoft 365 / SharePoint connection is required to upload or access documents. Reconnect Microsoft 365 and try again.",
    );
    this.name = "GraphAccessTokenError";
  }
}

/** Detect SharePoint/Graph 403 accessDenied errors. */
export function isGraphAccessDeniedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    /\b403\b/.test(message) ||
    /accessDenied/i.test(message) ||
    /Access denied/i.test(message) ||
    /Authorization_RequestDenied/i.test(message)
  );
}

export type SharePointTokenCandidate = {
  accessToken: string;
  source: "env" | "user";
  integrationId?: string;
};

export async function runWithSharePointTokenCandidates<T>(
  candidates: SharePointTokenCandidate[],
  operation: (accessToken: string) => Promise<T>,
  options?: { signedInUserHasToken?: boolean },
): Promise<T> {
  if (candidates.length === 0) {
    throw new GraphAccessTokenError();
  }

  let sawAccessDenied = false;

  for (const candidate of candidates) {
    try {
      return await operation(candidate.accessToken);
    } catch (error) {
      if (isGraphAccessDeniedError(error)) {
        sawAccessDenied = true;
        console.warn(
          JSON.stringify({
            event: "sharepoint_token_access_denied",
            source: candidate.source,
            integrationId: candidate.integrationId ?? null,
          }),
        );
        continue;
      }
      throw error;
    }
  }

  if (sawAccessDenied) {
    if (!options?.signedInUserHasToken) {
      throw new GraphAccessTokenError(
        "Your Microsoft 365 account needs to be reconnected to upload files to SharePoint.",
      );
    }
    throw new GraphAccessTokenError(
      "Your Microsoft 365 account does not have write access to the SmartCRM SharePoint site. Reconnect with an authorized account or ask a SharePoint admin for Edit access.",
    );
  }

  throw new GraphAccessTokenError();
}

/**
 * Execute a SharePoint Graph operation trying:
 * 1. MICROSOFT_GRAPH_ACCESS_TOKEN (optional app/daemon token)
 * 2. Signed-in user's own active M365 OAuth token(s) strictly scoped to `userId`
 * Never falls back to another colleague's delegated M365 token.
 */
export async function withSharePointGraphToken<T>(
  operation: (accessToken: string) => Promise<T>,
  options?: { userId?: string },
): Promise<T> {
  const candidates: SharePointTokenCandidate[] = [];
  const envToken = process.env.MICROSOFT_GRAPH_ACCESS_TOKEN?.trim();
  if (envToken) {
    candidates.push({ accessToken: envToken, source: "env" });
  }

  const userId =
    options?.userId?.trim() ||
    (await getOptionalSessionActor().catch(() => null))?.userId ||
    undefined;

  if (userId) {
    const scoped: ActiveM365AccessTokenCandidate[] = await getAllActiveM365AccessTokens({
      userId,
      requiredAnyScopes: SHAREPOINT_REQUIRED_ANY_SCOPES,
    });

    const seenIds = new Set<string>();
    for (const row of scoped) {
      seenIds.add(row.integrationId);
      candidates.push({
        accessToken: row.accessToken,
        source: "user",
        integrationId: row.integrationId,
      });
    }

    if (scoped.length === 0) {
      const anyActive = await getAllActiveM365AccessTokens({ userId });
      for (const row of anyActive) {
        if (seenIds.has(row.integrationId)) continue;
        candidates.push({
          accessToken: row.accessToken,
          source: "user",
          integrationId: row.integrationId,
        });
      }
    }
  }

  const signedInUserHasToken = candidates.some((c) => c.source === "user");
  return runWithSharePointTokenCandidates(candidates, operation, {
    signedInUserHasToken,
  });
}

export type GraphAccessTokenDeps = {
  envToken?: string;
  getSessionUserId: () => Promise<string | undefined>;
  getActiveToken: (
    userId: string,
    options?: { requiredAnyScopes?: string[] },
  ) => Promise<{ accessToken: string; integrationId: string } | null>;
};

export async function resolveGraphAccessTokenWithDeps(
  deps: GraphAccessTokenDeps,
): Promise<string> {
  const envToken = deps.envToken?.trim();
  if (envToken) return envToken;

  const userId = (await deps.getSessionUserId().catch(() => undefined))?.trim();
  if (!userId) {
    throw new GraphAccessTokenError();
  }

  const userScoped = await deps.getActiveToken(userId, {
    requiredAnyScopes: SHAREPOINT_REQUIRED_ANY_SCOPES,
  });
  if (userScoped?.accessToken) return userScoped.accessToken;

  const userAny = await deps.getActiveToken(userId);
  if (userAny?.accessToken) return userAny.accessToken;

  throw new GraphAccessTokenError();
}

/**
 * Resolve a Graph access token for SharePoint operations
 * (folder provisioning, SmartDoc upload/delete/read, column sync).
 * Prefers MICROSOFT_GRAPH_ACCESS_TOKEN (app/daemon), then the signed-in
 * user's own M365 OAuth integration (never another user's integration).
 */
export async function getGraphAccessToken(userId?: string): Promise<string> {
  return resolveGraphAccessTokenWithDeps({
    envToken: process.env.MICROSOFT_GRAPH_ACCESS_TOKEN,
    getSessionUserId: async () => {
      if (userId?.trim()) return userId.trim();
      const actor = await getOptionalSessionActor();
      return actor?.userId;
    },
    getActiveToken: (scopedUserId, options) =>
      getActiveM365AccessToken(scopedUserId, options),
  });
}
