import { getActiveM365AccessToken } from "@/lib/m365-client";
import { getSessionAzureOid } from "@/lib/m365/session-graph-user";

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

export type GraphAccessTokenDeps = {
  envToken?: string;
  getSessionOid: () => Promise<string | undefined>;
  getActiveToken: (
    userObjectId?: string,
    options?: { requiredAnyScopes?: string[] },
  ) => Promise<{ accessToken: string; integrationId: string } | null>;
};

export async function resolveGraphAccessTokenWithDeps(
  deps: GraphAccessTokenDeps,
): Promise<string> {
  const envToken = deps.envToken?.trim();
  if (envToken) return envToken;

  const oid = await deps.getSessionOid().catch(() => undefined);

  if (oid) {
    const userScoped = await deps.getActiveToken(oid, {
      requiredAnyScopes: SHAREPOINT_REQUIRED_ANY_SCOPES,
    });
    if (userScoped?.accessToken) return userScoped.accessToken;
  }

  const orgScoped = await deps.getActiveToken(undefined, {
    requiredAnyScopes: SHAREPOINT_REQUIRED_ANY_SCOPES,
  });
  if (orgScoped?.accessToken) return orgScoped.accessToken;

  if (oid) {
    const userAny = await deps.getActiveToken(oid);
    if (userAny?.accessToken) return userAny.accessToken;
  }

  const orgAny = await deps.getActiveToken();
  if (orgAny?.accessToken) return orgAny.accessToken;

  throw new GraphAccessTokenError();
}

/**
 * Resolve a Graph access token for shared SharePoint operations
 * (folder provisioning, SmartDoc upload/delete/read, column sync).
 * Prefers MICROSOFT_GRAPH_ACCESS_TOKEN (app/daemon), then the signed-in
 * user's M365 OAuth integration, then any active org integration.
 */
export async function getGraphAccessToken(): Promise<string> {
  return resolveGraphAccessTokenWithDeps({
    envToken: process.env.MICROSOFT_GRAPH_ACCESS_TOKEN,
    getSessionOid: () => getSessionAzureOid(),
    getActiveToken: (userObjectId, options) =>
      getActiveM365AccessToken(userObjectId, options),
  });
}
