import { outlookComposeHref } from "@/lib/compose-actions";
import { getPrisma } from "@/lib/prisma";
import { decryptToken, encryptToken, usesDevEncryptionFallback } from "@/lib/encryption";
import {
  getAzureAdClientId,
  getAzureAdClientSecret,
  getAzureAdTenantId,
} from "@/lib/auth-env";
import {
  assertTrustedGraphBearerUrl as assertTrustedGraphBearerUrlBase,
  isTrustedGraphBearerUrl as isTrustedGraphBearerUrlBase,
} from "@/lib/m365/graph-url-safety";
import { toGraphRestMessageId } from "@/lib/m365/outlook-selection";
import { Buffer } from "buffer";

const GRAPH_BASE =
  process.env.MICROSOFT_GRAPH_BASE_URL?.replace(/\/$/, "") ||
  "https://graph.microsoft.com/v1.0";

const TOKEN_REQUEST_TIMEOUT_MS = 15_000;
const GRAPH_BINARY_TIMEOUT_MS = 30_000;

/** Microsoft Graph mail/calendar subscription max lifetime ≈ 4230 minutes (≈ 3 days). */
export const M365_SUBSCRIPTION_RENEWAL_MINUTES = 4230;

export function isTrustedGraphBearerUrl(url: string): boolean {
  return isTrustedGraphBearerUrlBase(url, GRAPH_BASE);
}

export function assertTrustedGraphBearerUrl(url: string): void {
  assertTrustedGraphBearerUrlBase(url, GRAPH_BASE);
}

/**
 * Delegated Graph scopes for Outlook + SharePoint document backend.
 * Override with M365_OAUTH_SCOPES (space/comma separated) when needed.
 */
const DEFAULT_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  "User.Read",
  "Chat.ReadWrite",
  "Mail.Read",
  "Mail.Send",
  "Calendars.Read",
  "Calendars.ReadWrite",
  "Files.ReadWrite.All",
  "Sites.ReadWrite.All",
  /** FS-018 Execute in Planner / To Do create */
  "Tasks.ReadWrite",
  /** FS-018 weekly Adaptive Card to bound project channels */
  "ChannelMessage.Send",
];

export const SMARTCRM_MASTER_CATEGORY = "SmartCRM";

/**
 * DB-only marker: m365CategoryName values starting with this were set by the
 * user (link action / draft inherit), not by legacy sync pollution.
 */
export const SMARTCRM_CATEGORY_INTENT_PREFIX = "intent:";

export function toIntentionalCategoryLabel(outlookCategoryName: string): string {
  const trimmed = outlookCategoryName.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith(SMARTCRM_CATEGORY_INTENT_PREFIX)) return trimmed;
  return `${SMARTCRM_CATEGORY_INTENT_PREFIX}${trimmed}`;
}

export function fromIntentionalCategoryLabel(
  stored: string | null | undefined,
): string | null {
  if (!stored?.trim()) return null;
  const trimmed = stored.trim();
  if (trimmed.startsWith(SMARTCRM_CATEGORY_INTENT_PREFIX)) {
    return trimmed.slice(SMARTCRM_CATEGORY_INTENT_PREFIX.length).trim() || null;
  }
  // Legacy pollution (no intent marker) is not a displayable intentional tag.
  return null;
}

export function isIntentionalCategoryLabel(
  stored: string | null | undefined,
): boolean {
  return Boolean(fromIntentionalCategoryLabel(stored));
}

export type M365TokenSet = {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt: Date | null;
  scope?: string | null;
  idToken?: string | null;
};

export type GraphMailMessage = {
  id: string;
  conversationId?: string;
  subject?: string;
  bodyPreview?: string;
  webLink?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  toRecipients?: Array<{ emailAddress?: { address?: string } }>;
  ccRecipients?: Array<{ emailAddress?: { address?: string } }>;
  sentDateTime?: string;
  receivedDateTime?: string;
  categories?: string[];
  hasAttachments?: boolean;
  "@removed"?: { reason?: string };
};

export type GraphMailMessageView = {
  webLink: string | null;
  bodyPreview: string | null;
  bodyText: string | null;
};

export type MailDeltaPage = {
  value: GraphMailMessage[];
  deltaLink?: string;
  nextLink?: string;
};

function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function m365RedirectUri(): string {
  return `${appBaseUrl()}/api/auth/m365/callback`;
}

export function m365OAuthScopes(): string[] {
  const raw = process.env.M365_OAUTH_SCOPES?.trim();
  if (!raw) return DEFAULT_SCOPES;
  return raw.split(/[\s,]+/).filter(Boolean);
}

function tenantId(): string {
  return getAzureAdTenantId() || "organizations";
}

function clientId(): string {
  const id = getAzureAdClientId();
  if (!id) throw new Error("AZURE_AD_CLIENT_ID is not configured");
  return id;
}

function clientSecret(): string {
  const secret = getAzureAdClientSecret();
  if (!secret) throw new Error("AZURE_AD_CLIENT_SECRET is not configured");
  return secret;
}

export function buildM365AuthorizationUrl(
  state: string,
  options?: { prompt?: "consent"; loginHint?: string | null },
): string {
  const params = new URLSearchParams({
    client_id: clientId(),
    response_type: "code",
    redirect_uri: m365RedirectUri(),
    response_mode: "query",
    scope: m365OAuthScopes().join(" "),
    state,
  });
  if (options?.prompt) params.set("prompt", options.prompt);
  if (options?.loginHint?.trim()) params.set("login_hint", options.loginHint.trim());
  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId())}/oauth2/v2.0/authorize?${params.toString()}`;
}

async function tokenRequest(body: URLSearchParams): Promise<M365TokenSet> {
  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId())}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS),
    },
  );
  const payload = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    id_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !payload.access_token) {
    throw new Error(
      payload.error_description ||
        payload.error ||
        `Token exchange failed (${response.status})`,
    );
  }
  const expiresAt =
    typeof payload.expires_in === "number"
      ? new Date(Date.now() + payload.expires_in * 1000)
      : null;
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? null,
    expiresAt,
    scope: payload.scope ?? null,
    idToken: payload.id_token ?? null,
  };
}

export async function exchangeM365AuthCode(code: string): Promise<M365TokenSet> {
  const body = new URLSearchParams({
    client_id: clientId(),
    client_secret: clientSecret(),
    grant_type: "authorization_code",
    code,
    redirect_uri: m365RedirectUri(),
    scope: m365OAuthScopes().join(" "),
  });
  return tokenRequest(body);
}

export async function refreshM365AccessToken(
  refreshToken: string,
  grantedScopes?: string | null,
): Promise<M365TokenSet> {
  const tryRefresh = (scope?: string) => {
    const body = new URLSearchParams({
      client_id: clientId(),
      client_secret: clientSecret(),
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    if (scope?.trim()) {
      body.set("scope", scope.trim());
    }
    return tokenRequest(body);
  };

  try {
    return await tryRefresh(m365OAuthScopes().join(" "));
  } catch (primaryError) {
    // If DEFAULT_SCOPES gained new scopes since the user originally consented,
    // Entra rejects the refresh with AADSTS65001. Retry with already-granted
    // scopes (and finally without scope) so existing SharePoint & mail tokens
    // keep refreshing cleanly until the user re-consents.
    const fallbackScope = grantedScopes?.trim();
    if (fallbackScope) {
      try {
        const scopes = fallbackScope.includes("offline_access")
          ? fallbackScope
          : `${fallbackScope} offline_access`;
        return await tryRefresh(scopes);
      } catch {
        // Fall through to scopeless refresh
      }
    }
    try {
      return await tryRefresh();
    } catch {
      throw primaryError;
    }
  }
}

export class GraphApiError extends Error {
  readonly status: number;
  readonly graphCode: string | null;
  readonly graphRequestId: string | null;
  readonly clientRequestId: string;
  readonly retryAfterMs: number | null;
  readonly endpointTemplate: string;

  constructor(input: {
    message: string;
    status: number;
    graphCode?: string | null;
    graphRequestId?: string | null;
    clientRequestId: string;
    retryAfterMs?: number | null;
    endpointTemplate: string;
  }) {
    super(input.message);
    this.name = "GraphApiError";
    this.status = input.status;
    this.graphCode = input.graphCode ?? null;
    this.graphRequestId = input.graphRequestId ?? null;
    this.clientRequestId = input.clientRequestId;
    this.retryAfterMs = input.retryAfterMs ?? null;
    this.endpointTemplate = input.endpointTemplate;
  }

  get isConsentRequired(): boolean {
    if (this.status === 403) return true;
    const code = (this.graphCode ?? "").toLowerCase();
    return code.includes("accessdenied") || code.includes("authorization");
  }

  get isNotFound(): boolean {
    return this.status === 404 || (this.graphCode ?? "").toLowerCase().includes("itemnotfound");
  }

  get isConflict(): boolean {
    return this.status === 412 || this.status === 409;
  }

  get isThrottled(): boolean {
    return this.status === 429 || this.status === 503 || this.status === 504;
  }
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15_000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.min(parsedDate - Date.now(), 15_000));
  }
  return null;
}

function sanitizeEndpointTemplate(path: string): string {
  const withoutBase = path.replace(/^https?:\/\/[^/]+\/v1\.0/i, "");
  return withoutBase.split("?")[0] || "/";
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type GraphRequestOptions = RequestInit & {
  timeoutMs?: number;
  clientRequestId?: string;
  retryOnThrottle?: boolean;
  maxRetries?: number;
};

export type GraphRequestWithMetaResult<T> =
  | { notModified: true; status: 304; etag: string | null; graphRequestId: string | null; clientRequestId: string }
  | { notModified: false; status: number; data: T; etag: string | null; graphRequestId: string | null; clientRequestId: string };

export async function graphRequestWithMeta<T>(
  accessToken: string,
  path: string,
  options?: GraphRequestOptions,
): Promise<GraphRequestWithMetaResult<T>> {
  const url = path.startsWith("http")
    ? path
    : `${GRAPH_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
  assertTrustedGraphBearerUrl(url);
  const method = (options?.method ?? "GET").toUpperCase();
  const clientRequestId = options?.clientRequestId ?? crypto.randomUUID();
  const timeoutMs = options?.timeoutMs ?? (method === "GET" ? 10_000 : 15_000);
  const canRetry = options?.retryOnThrottle ?? method === "GET";
  const maxRetries = canRetry ? Math.min(Math.max(options?.maxRetries ?? 2, 0), 3) : 0;
  const endpointTemplate = sanitizeEndpointTemplate(path);

  let attempt = 0;
  while (true) {
    const signal = options?.signal ?? AbortSignal.timeout(timeoutMs);
    const response = await fetch(url, {
      ...options,
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "client-request-id": clientRequestId,
        "return-client-request-id": "true",
        ...(options?.headers ?? {}),
      },
    });

    const graphRequestId = response.headers.get("request-id") ?? response.headers.get("x-ms-ags-diagnostic");
    const etag = response.headers.get("etag");

    if (response.status === 304) {
      return {
        notModified: true,
        status: 304,
        etag,
        graphRequestId,
        clientRequestId,
      };
    }

    if (response.status === 204) {
      return {
        notModified: false,
        status: 204,
        data: undefined as T,
        etag,
        graphRequestId,
        clientRequestId,
      };
    }

    const payload = (await response.json().catch(() => ({}))) as T & {
      error?: { message?: string; code?: string };
      "@odata.etag"?: string;
    };

    if (!response.ok) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
      const isThrottleStatus = response.status === 429 || response.status === 503 || response.status === 504;
      if (isThrottleStatus && attempt < maxRetries) {
        const baseDelay = retryAfterMs ?? Math.min(500 * 2 ** attempt, 4_000);
        const jitter = Math.floor(Math.random() * 250);
        attempt += 1;
        await sleepMs(baseDelay + jitter);
        continue;
      }

      const message =
        payload?.error?.message ||
        payload?.error?.code ||
        `Graph request failed (${response.status})`;
      throw new GraphApiError({
        message,
        status: response.status,
        graphCode: payload?.error?.code ?? null,
        graphRequestId,
        clientRequestId,
        retryAfterMs,
        endpointTemplate,
      });
    }

    const resolvedEtag = etag ?? (typeof payload?.["@odata.etag"] === "string" ? payload["@odata.etag"] : null);
    return {
      notModified: false,
      status: response.status,
      data: payload,
      etag: resolvedEtag,
      graphRequestId,
      clientRequestId,
    };
  }
}

export async function graphRequest<T>(
  accessToken: string,
  path: string,
  init?: GraphRequestOptions,
): Promise<T> {
  const result = await graphRequestWithMeta<T>(accessToken, path, init);
  if (result.notModified) {
    return undefined as T;
  }
  return result.data;
}

export async function fetchGraphMe(accessToken: string): Promise<{
  id: string;
  mail?: string | null;
  userPrincipalName?: string | null;
  displayName?: string | null;
}> {
  return graphRequest(accessToken, "/me?$select=id,mail,userPrincipalName,displayName");
}

export async function ensureSmartCrmMasterCategory(accessToken: string): Promise<void> {
  const existing = await graphRequest<{
    value?: Array<{ displayName?: string }>;
  }>(accessToken, "/me/outlook/masterCategories");
  const hasSmartCrm = (existing.value ?? []).some(
    (category) => category.displayName?.toLowerCase() === SMARTCRM_MASTER_CATEGORY.toLowerCase(),
  );
  if (hasSmartCrm) return;

  await graphRequest(accessToken, "/me/outlook/masterCategories", {
    method: "POST",
    body: JSON.stringify({
      displayName: SMARTCRM_MASTER_CATEGORY,
      color: "preset0",
    }),
  });
}

export function buildOpportunityCategoryName(opportunityName: string): string {
  const sanitized = opportunityName.replace(/[^\w\s\-./]/g, "").trim().slice(0, 80);
  return `${SMARTCRM_MASTER_CATEGORY} / ${sanitized || "Opportunity"}`;
}

export function buildProjectCategoryName(projectName: string): string {
  const sanitized = projectName.replace(/[^\w\s\-./]/g, "").trim().slice(0, 70);
  return `${SMARTCRM_MASTER_CATEGORY} / Project · ${sanitized || "Project"}`;
}

/** True for master "SmartCRM" or deal/project labels "SmartCRM / …". */
export function isSmartCrmManagedCategory(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return (
    normalized === SMARTCRM_MASTER_CATEGORY.toLowerCase() ||
    normalized.startsWith(`${SMARTCRM_MASTER_CATEGORY.toLowerCase()} /`) ||
    normalized.startsWith(`${SMARTCRM_MASTER_CATEGORY.toLowerCase()}/`)
  );
}

export function extractSmartCrmDealCategory(
  categories: string[] | null | undefined,
): string | null {
  for (const category of categories ?? []) {
    const trimmed = category.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (
      lower.startsWith(`${SMARTCRM_MASTER_CATEGORY.toLowerCase()} /`) ||
      lower.startsWith(`${SMARTCRM_MASTER_CATEGORY.toLowerCase()}/`)
    ) {
      return trimmed;
    }
  }
  return null;
}

async function readMessageCategories(
  accessToken: string,
  externalMessageId: string,
  existingCategories?: string[],
): Promise<string[]> {
  if (existingCategories) return existingCategories;
  const messageId = toGraphRestMessageId(externalMessageId);
  const message = await graphRequest<{ categories?: string[] }>(
    accessToken,
    `/me/messages/${encodeURIComponent(messageId)}?$select=categories`,
  );
  return message.categories ?? [];
}

/**
 * Apply intentional SmartCRM Outlook categories (master + one deal/project label).
 * Replaces any prior SmartCRM-managed categories so stale VEAS tags cannot stick.
 */
export async function applySmartCrmCategories(
  accessToken: string,
  externalMessageId: string,
  options?: {
    opportunityName?: string;
    projectName?: string;
    existingCategories?: string[];
  },
): Promise<string> {
  await ensureSmartCrmMasterCategory(accessToken);

  const dealCategory = options?.opportunityName?.trim()
    ? buildOpportunityCategoryName(options.opportunityName)
    : options?.projectName?.trim()
      ? buildProjectCategoryName(options.projectName)
      : null;

  const messageId = toGraphRestMessageId(externalMessageId);
  const current = await readMessageCategories(
    accessToken,
    messageId,
    options?.existingCategories,
  );

  const next = current.filter((category) => !isSmartCrmManagedCategory(category));
  next.push(SMARTCRM_MASTER_CATEGORY);
  if (dealCategory) next.push(dealCategory);

  await graphRequest(accessToken, `/me/messages/${encodeURIComponent(messageId)}`, {
    method: "PATCH",
    body: JSON.stringify({ categories: next }),
  });

  return dealCategory ?? SMARTCRM_MASTER_CATEGORY;
}

/** Remove SmartCRM master + deal/project categories from a Graph message. */
export async function stripSmartCrmCategories(
  accessToken: string,
  externalMessageId: string,
  options?: { existingCategories?: string[] },
): Promise<boolean> {
  const messageId = toGraphRestMessageId(externalMessageId);
  const current = await readMessageCategories(
    accessToken,
    messageId,
    options?.existingCategories,
  );
  const next = current.filter((category) => !isSmartCrmManagedCategory(category));
  if (next.length === current.length) return false;

  await graphRequest(accessToken, `/me/messages/${encodeURIComponent(messageId)}`, {
    method: "PATCH",
    body: JSON.stringify({ categories: next }),
  });
  return true;
}

/**
 * Find inbox/mailbox messages still carrying the SmartCRM master category
 * (used to scrub legacy sync pollution).
 */
export async function fetchMessagesWithSmartCrmMasterCategory(
  accessToken: string,
  top = 25,
): Promise<Array<{ id: string; categories: string[] }>> {
  const filter = encodeURIComponent(
    `categories/any(c:c eq '${SMARTCRM_MASTER_CATEGORY}')`,
  );
  const payload = await graphRequest<{
    value?: Array<{ id?: string; categories?: string[] }>;
  }>(
    accessToken,
    `/me/messages?$filter=${filter}&$select=id,categories&$top=${Math.min(Math.max(top, 1), 50)}`,
  );
  return (payload.value ?? [])
    .filter((row): row is { id: string; categories?: string[] } =>
      Boolean(row.id?.trim()),
    )
    .map((row) => ({
      id: row.id,
      categories: row.categories ?? [],
    }));
}

export type MailDeltaFolder = "inbox" | "sentitems";

export async function fetchMailDelta(
  accessToken: string,
  deltaOrNextUrl?: string | null,
  folder: MailDeltaFolder = "inbox",
): Promise<MailDeltaPage> {
  const path =
    deltaOrNextUrl ||
    `/me/mailFolders/${folder}/messages/delta?$select=id,conversationId,subject,bodyPreview,webLink,from,toRecipients,ccRecipients,sentDateTime,receivedDateTime,categories,hasAttachments`;

  const payload = await graphRequest<{
    value?: GraphMailMessage[];
    "@odata.nextLink"?: string;
    "@odata.deltaLink"?: string;
  }>(accessToken, path);

  return {
    value: payload.value ?? [],
    nextLink: payload["@odata.nextLink"],
    deltaLink: payload["@odata.deltaLink"],
  };
}

/**
 * Fetch Outlook webLink + plain-text body for SmartCRM preview / Open in Outlook.
 */
export async function fetchGraphMailMessageView(
  accessToken: string,
  externalMessageId: string,
): Promise<GraphMailMessageView> {
  const messageId = toGraphRestMessageId(externalMessageId);
  const payload = await graphRequest<{
    webLink?: string;
    bodyPreview?: string;
    body?: { contentType?: string; content?: string };
  }>(
    accessToken,
    `/me/messages/${encodeURIComponent(messageId)}?$select=webLink,bodyPreview,body`,
    {
      headers: {
        Prefer: 'outlook.body-content-type="text"',
      },
    },
  );

  const bodyContent = payload.body?.content?.trim() || null;
  return {
    webLink: payload.webLink?.trim() || null,
    bodyPreview: payload.bodyPreview?.trim() || null,
    bodyText: bodyContent ? bodyContent.slice(0, 12_000) : null,
  };
}

/** Extend a Graph change-notification subscription expiration (Gap 1). */
export async function renewGraphSubscription(
  accessToken: string,
  externalSubscriptionId: string,
  expiresAt: Date,
): Promise<{ id: string; expirationDateTime: string }> {
  return graphRequest(accessToken, `/subscriptions/${encodeURIComponent(externalSubscriptionId)}`, {
    method: "PATCH",
    body: JSON.stringify({
      expirationDateTime: expiresAt.toISOString(),
    }),
  });
}

/**
 * Persist or refresh the active M365 ExternalIntegration row after OAuth.
 * Scoped explicitly to `input.userId`; access / refresh tokens are encrypted at rest (AES-256-GCM).
 */
export async function upsertM365ExternalIntegration(input: {
  tokens: M365TokenSet;
  userId: string;
  tenantId?: string | null;
  userObjectId: string;
}): Promise<{ id: string; status: string }> {
  const scopedUserId = input.userId?.trim();
  if (!scopedUserId) {
    throw new Error("upsertM365ExternalIntegration requires an explicit userId");
  }

  const prisma = getPrisma();
  const existing =
    (await prisma.externalIntegration.findFirst({
      where: {
        provider: "m365_graph",
        userId: scopedUserId,
      },
    })) ??
    (await prisma.externalIntegration.findFirst({
      where: {
        provider: "m365_graph",
        userId: null,
        userObjectId: input.userObjectId,
      },
    }));

  if (existing?.accessToken && usesDevEncryptionFallback()) {
    try {
      decryptToken(existing.accessToken);
    } catch {
      throw new Error(
        "TOKEN_ENCRYPTION_SECRET is missing on this server. The existing Microsoft connection was left unchanged so production can still read it.",
      );
    }
  }

  const encryptedAccess = encryptToken(input.tokens.accessToken);
  const encryptedRefresh = input.tokens.refreshToken
    ? encryptToken(input.tokens.refreshToken)
    : existing?.refreshToken ?? null;

  const data = {
    provider: "m365_graph" as const,
    userId: scopedUserId,
    tenantId: input.tenantId ?? tenantId(),
    userObjectId: input.userObjectId,
    accessToken: encryptedAccess,
    refreshToken: encryptedRefresh,
    tokenExpiresAt: input.tokens.expiresAt,
    ...(input.tokens.scope !== undefined
      ? { grantedScopes: input.tokens.scope }
      : {}),
    status: "active",
  };

  if (existing) {
    const updated = await prisma.externalIntegration.update({
      where: { id: existing.id },
      data,
    });
    return { id: updated.id, status: updated.status };
  }

  const created = await prisma.externalIntegration.create({ data });
  return { id: created.id, status: created.status };
}

/** Check whether a space-delimited Entra scope string includes a required delegated scope. */
export function hasM365Scope(grantedScopes: string | null | undefined, requiredScope: string): boolean {
  if (!grantedScopes) return false;
  const target = requiredScope.trim().toLowerCase();
  if (!target) return false;
  return grantedScopes
    .split(/\s+/)
    .some((token) => {
      const normalized = token.trim().toLowerCase();
      return (
        normalized === target ||
        normalized.endsWith(`/${target}`)
      );
    });
}

/** Best-effort extract `scp` claim from an Entra JWT access token when `grantedScopes` has not been persisted yet. */
export function extractScopesFromJwt(accessToken: string): string | null {
  try {
    const parts = accessToken.split(".");
    if (parts.length < 2) return null;
    const payload = JSON.parse(
      Buffer.from(parts[1]!, "base64url").toString("utf8"),
    ) as { scp?: unknown };
    return typeof payload.scp === "string" && payload.scp.trim() ? payload.scp.trim() : null;
  } catch {
    return null;
  }
}

export type StrictM365TokenResult =
  | {
      ok: true;
      accessToken: string;
      integrationId: string;
      userObjectId: string;
      grantedScopes: string | null;
    }
  | {
      ok: false;
      code:
        | "MISSING_SESSION_OID"
        | "NOT_CONNECTED"
        | "DECRYPT_FAILED"
        | "ENCRYPTION_SECRET_MISSING"
        | "REFRESH_FAILED";
    };

/**
 * Strict per-user M365 access token resolver for calendar operations.
 * Never falls back to another colleague's ExternalIntegration row.
 */
export async function getStrictM365AccessToken(
  userObjectId: string | undefined | null,
): Promise<StrictM365TokenResult> {
  const oid = userObjectId?.trim();
  if (!oid) {
    console.warn(JSON.stringify({ event: "m365_token_outcome", outcome: "missing_session_oid" }));
    return { ok: false, code: "MISSING_SESSION_OID" };
  }

  const prisma = getPrisma();
  const integrations = await prisma.externalIntegration.findMany({
    where: {
      provider: "m365_graph",
      status: "active",
      userObjectId: oid,
    },
    orderBy: { updatedAt: "desc" },
    take: 3,
  });

  if (integrations.length === 0) {
    console.info(JSON.stringify({ event: "m365_token_outcome", outcome: "not_connected", userAzureOid: oid }));
    return { ok: false, code: "NOT_CONNECTED" };
  }

  let sawDecryptFailure = false;
  let sawRefreshFailure = false;

  for (const integration of integrations) {
    if (!integration.accessToken) continue;

    let accessToken: string;
    try {
      accessToken = decryptToken(integration.accessToken);
    } catch {
      sawDecryptFailure = true;
      console.warn(
        JSON.stringify({
          event: "m365_token_outcome",
          outcome: "decrypt_failed",
          userAzureOid: oid,
          integrationId: integration.id,
        }),
      );
      continue;
    }

    const expiresSoon =
      integration.tokenExpiresAt != null &&
      integration.tokenExpiresAt.getTime() < Date.now() + 60_000;

    if (!expiresSoon) {
      const scopes = integration.grantedScopes ?? extractScopesFromJwt(accessToken);
      if (scopes && !integration.grantedScopes) {
        void prisma.externalIntegration
          .update({ where: { id: integration.id }, data: { grantedScopes: scopes } })
          .catch(() => undefined);
      }
      return {
        ok: true,
        accessToken,
        integrationId: integration.id,
        userObjectId: oid,
        grantedScopes: scopes,
      };
    }

    if (!integration.refreshToken) {
      await prisma.externalIntegration.update({
        where: { id: integration.id },
        data: { status: "error" },
      });
      sawRefreshFailure = true;
      continue;
    }

    try {
      const refreshToken = decryptToken(integration.refreshToken);
      const refreshed = await refreshM365AccessToken(refreshToken, integration.grantedScopes);
      const resolvedScopes =
        refreshed.scope ?? extractScopesFromJwt(refreshed.accessToken) ?? integration.grantedScopes;
      await prisma.externalIntegration.update({
        where: { id: integration.id },
        data: {
          accessToken: encryptToken(refreshed.accessToken),
          refreshToken: refreshed.refreshToken
            ? encryptToken(refreshed.refreshToken)
            : integration.refreshToken,
          tokenExpiresAt: refreshed.expiresAt,
          grantedScopes: resolvedScopes,
          status: "active",
        },
      });
      return {
        ok: true,
        accessToken: refreshed.accessToken,
        integrationId: integration.id,
        userObjectId: oid,
        grantedScopes: resolvedScopes,
      };
    } catch {
      sawRefreshFailure = true;
      console.warn(
        JSON.stringify({
          event: "m365_token_outcome",
          outcome: "refresh_failed",
          userAzureOid: oid,
          integrationId: integration.id,
        }),
      );
      continue;
    }
  }

  return {
    ok: false,
    code: sawRefreshFailure
      ? "REFRESH_FAILED"
      : sawDecryptFailure
        ? usesDevEncryptionFallback()
          ? "ENCRYPTION_SECRET_MISSING"
          : "DECRYPT_FAILED"
        : "NOT_CONNECTED",
  };
}

export type StoredM365TokenCheck =
  | { ok: true }
  | {
      ok: false;
      reason: "MISSING_TOKEN" | "ENCRYPTION_SECRET_MISSING" | "TOKEN_UNREADABLE" | "REFRESH_TOKEN_MISSING";
    };

/**
 * Non-network integrity check for a persisted ExternalIntegration row.
 * Verifies the encrypted access token (and refresh token when expired) can be
 * decrypted with the server's current TOKEN_ENCRYPTION_SECRET.
 */
export function verifyStoredM365TokenReadable(integration: {
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: Date | null;
}): StoredM365TokenCheck {
  if (!integration.accessToken) {
    return { ok: false, reason: "MISSING_TOKEN" };
  }
  try {
    decryptToken(integration.accessToken);
  } catch {
    return {
      ok: false,
      reason: usesDevEncryptionFallback()
        ? "ENCRYPTION_SECRET_MISSING"
        : "TOKEN_UNREADABLE",
    };
  }

  const expiresSoon =
    integration.tokenExpiresAt != null &&
    integration.tokenExpiresAt.getTime() < Date.now() + 60_000;

  if (expiresSoon) {
    if (!integration.refreshToken) {
      return { ok: false, reason: "REFRESH_TOKEN_MISSING" };
    }
    try {
      decryptToken(integration.refreshToken);
    } catch {
      return {
        ok: false,
        reason: usesDevEncryptionFallback()
          ? "ENCRYPTION_SECRET_MISSING"
          : "TOKEN_UNREADABLE",
      };
    }
  }

  return { ok: true };
}

/**
 * Resolve a usable access token for an active M365 integration owned by `userId` (refresh if expired).
 * Strictly scoped to `where: { userId }` — never falls back to another user's integration.
 * Decrypts tokens from Prisma before Graph / token endpoint use.
 */
export async function getActiveM365AccessToken(
  userId: string,
  options?: { requiredAnyScopes?: string[] },
): Promise<{ accessToken: string; integrationId: string; grantedScopes?: string | null } | null> {
  const scopedUserId = userId?.trim();
  if (!scopedUserId) {
    return null;
  }

  const prisma = getPrisma();
  const integrations = await prisma.externalIntegration.findMany({
    where: {
      provider: "m365_graph",
      status: "active",
      userId: scopedUserId,
    },
    orderBy: { updatedAt: "desc" },
    take: 10,
  });

  const requiredAny = options?.requiredAnyScopes?.filter((s) => s.trim().length > 0) ?? [];
  const matchesRequiredScope = (scopes: string | null): "yes" | "no" | "unknown" => {
    if (requiredAny.length === 0) return "yes";
    if (!scopes) return "unknown";
    return requiredAny.some((req) => hasM365Scope(scopes, req)) ? "yes" : "no";
  };

  let unknownScopeCandidate: {
    accessToken: string;
    integrationId: string;
    grantedScopes: string | null;
  } | null = null;

  for (const integration of integrations) {
    if (!integration.accessToken) continue;

    let accessToken: string;
    try {
      accessToken = decryptToken(integration.accessToken);
    } catch {
      // Encrypted with a different environment's TOKEN_ENCRYPTION_SECRET; try next row.
      console.warn(
        JSON.stringify({
          event: "m365_token_outcome",
          outcome: "decrypt_failed",
          integrationId: integration.id,
          userAzureOid: integration.userObjectId ?? null,
        }),
      );
      continue;
    }

    const expiresSoon =
      integration.tokenExpiresAt != null &&
      integration.tokenExpiresAt.getTime() < Date.now() + 60_000;

    if (!expiresSoon) {
      const scopes = integration.grantedScopes ?? extractScopesFromJwt(accessToken);
      const scopeMatch = matchesRequiredScope(scopes);
      if (scopeMatch === "yes") {
        return { accessToken, integrationId: integration.id, grantedScopes: scopes };
      }
      if (scopeMatch === "unknown" && !unknownScopeCandidate) {
        unknownScopeCandidate = {
          accessToken,
          integrationId: integration.id,
          grantedScopes: scopes,
        };
      }
      continue;
    }

    if (!integration.refreshToken) {
      await prisma.externalIntegration.update({
        where: { id: integration.id },
        data: { status: "error" },
      });
      continue;
    }

    try {
      const refreshToken = decryptToken(integration.refreshToken);
      const refreshed = await refreshM365AccessToken(refreshToken, integration.grantedScopes);
      const resolvedScopes =
        refreshed.scope ?? extractScopesFromJwt(refreshed.accessToken) ?? integration.grantedScopes;
      await prisma.externalIntegration.update({
        where: { id: integration.id },
        data: {
          accessToken: encryptToken(refreshed.accessToken),
          refreshToken: refreshed.refreshToken
            ? encryptToken(refreshed.refreshToken)
            : integration.refreshToken,
          tokenExpiresAt: refreshed.expiresAt,
          grantedScopes: resolvedScopes,
          status: "active",
        },
      });

      const scopeMatch = matchesRequiredScope(resolvedScopes);
      if (scopeMatch === "yes") {
        return {
          accessToken: refreshed.accessToken,
          integrationId: integration.id,
          grantedScopes: resolvedScopes,
        };
      }
      if (scopeMatch === "unknown" && !unknownScopeCandidate) {
        unknownScopeCandidate = {
          accessToken: refreshed.accessToken,
          integrationId: integration.id,
          grantedScopes: resolvedScopes,
        };
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: "m365_token_outcome",
          outcome: "refresh_failed",
          integrationId: integration.id,
          userAzureOid: integration.userObjectId ?? null,
          reason: error instanceof Error ? error.message.slice(0, 160) : "unknown",
        }),
      );
      continue;
    }
  }

  return unknownScopeCandidate;
}

/**
 * Attach an orphaned (userId null) active M365 row to the signed-in SmartCRM user
 * when `userObjectId` matches their Entra OID. Safe reclaim only — never steals a
 * row already owned by another userId.
 */
export async function claimOrphanedM365IntegrationForActor(input: {
  userId: string;
  azureOid: string;
}): Promise<{ integrationId: string } | null> {
  const userId = input.userId?.trim();
  const azureOid = input.azureOid?.trim();
  if (!userId || !azureOid) return null;

  const prisma = getPrisma();
  const orphan = await prisma.externalIntegration.findFirst({
    where: {
      provider: "m365_graph",
      status: "active",
      userId: null,
      userObjectId: azureOid,
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });
  if (!orphan) return null;

  const updated = await prisma.externalIntegration.update({
    where: { id: orphan.id },
    data: { userId },
    select: { id: true },
  });
  console.info(
    JSON.stringify({
      event: "m365_token_outcome",
      outcome: "orphan_claimed",
      integrationId: updated.id,
      userAzureOid: azureOid,
    }),
  );
  return { integrationId: updated.id };
}

export type ResolveActorM365AccessTokenDeps = {
  getByUserId: (
    userId: string,
    options?: { requiredAnyScopes?: string[] },
  ) => Promise<{ accessToken: string; integrationId: string; grantedScopes?: string | null } | null>;
  claimOrphan: (input: {
    userId: string;
    azureOid: string;
  }) => Promise<{ integrationId: string } | null>;
  getStrictByOid: (
    azureOid: string | null | undefined,
  ) => Promise<StrictM365TokenResult>;
  ensureOwnedByActor: (input: {
    integrationId: string;
    userId: string;
    azureOid: string;
  }) => Promise<boolean>;
};

/**
 * Resolve Graph access for a session actor.
 * 1) userId-owned active integration
 * 2) claim orphan matching Entra OID, then retry
 * 3) OID-matched integration already owned by this userId (strict path)
 * Never borrows another colleague's userId-owned row.
 */
export async function resolveActorM365AccessTokenWithDeps(
  actor: { userId: string; azureOid?: string | null },
  deps: ResolveActorM365AccessTokenDeps,
  options?: { requiredAnyScopes?: string[] },
): Promise<{ accessToken: string; integrationId: string; grantedScopes?: string | null } | null> {
  const userId = actor.userId?.trim();
  if (!userId) return null;

  const byUser = await deps.getByUserId(userId, options);
  if (byUser) return byUser;

  const azureOid = actor.azureOid?.trim() || "";
  if (!azureOid) return null;

  const claimed = await deps.claimOrphan({ userId, azureOid });
  if (claimed) {
    const afterClaim = await deps.getByUserId(userId, options);
    if (afterClaim) return afterClaim;
  }

  const strict = await deps.getStrictByOid(azureOid);
  if (!strict.ok) return null;

  const owned = await deps.ensureOwnedByActor({
    integrationId: strict.integrationId,
    userId,
    azureOid,
  });
  if (!owned) return null;

  return {
    accessToken: strict.accessToken,
    integrationId: strict.integrationId,
    grantedScopes: strict.grantedScopes,
  };
}

/**
 * Ensure an OID-matched integration is owned by `userId` before expectedUserId
 * Graph callers run. Claims only when userId is null or already this actor.
 */
export async function ensureM365IntegrationOwnedByActor(input: {
  integrationId: string;
  userId: string;
  azureOid: string;
}): Promise<boolean> {
  const integrationId = input.integrationId?.trim();
  const userId = input.userId?.trim();
  const azureOid = input.azureOid?.trim();
  if (!integrationId || !userId || !azureOid) return false;

  const prisma = getPrisma();
  const row = await prisma.externalIntegration.findUnique({
    where: { id: integrationId },
    select: { id: true, userId: true, userObjectId: true, provider: true, status: true },
  });
  if (
    !row ||
    row.provider !== "m365_graph" ||
    row.status !== "active" ||
    row.userObjectId !== azureOid
  ) {
    return false;
  }
  if (row.userId && row.userId !== userId) {
    return false;
  }
  if (!row.userId) {
    await prisma.externalIntegration.update({
      where: { id: row.id },
      data: { userId },
    });
  }
  return true;
}

/** Session-actor Graph token: userId first, then Entra OID orphan reclaim. */
export async function resolveActorM365AccessToken(
  actor: { userId: string; azureOid?: string | null },
  options?: { requiredAnyScopes?: string[] },
): Promise<{ accessToken: string; integrationId: string; grantedScopes?: string | null } | null> {
  return resolveActorM365AccessTokenWithDeps(
    actor,
    {
      getByUserId: getActiveM365AccessToken,
      claimOrphan: claimOrphanedM365IntegrationForActor,
      getStrictByOid: getStrictM365AccessToken,
      ensureOwnedByActor: ensureM365IntegrationOwnedByActor,
    },
    options,
  );
}

export type ActiveM365AccessTokenCandidate = {
  accessToken: string;
  integrationId: string;
  userObjectId: string | null;
  grantedScopes: string | null;
  isPreferredUser: boolean;
};

/**
 * Resolve all usable active M365 access tokens owned by `options.userId`,
 * ordered with scope-matched integrations before unknown-scope entries.
 * Strictly scoped to `where: { userId }` — never borrows another colleague's delegated token.
 */
export async function getAllActiveM365AccessTokens(options: {
  userId: string;
  requiredAnyScopes?: string[];
}): Promise<ActiveM365AccessTokenCandidate[]> {
  const scopedUserId = options?.userId?.trim();
  if (!scopedUserId) {
    return [];
  }

  const prisma = getPrisma();
  const integrations = await prisma.externalIntegration.findMany({
    where: {
      provider: "m365_graph",
      status: "active",
      userId: scopedUserId,
    },
    orderBy: { updatedAt: "desc" },
    take: 10,
  });

  const ordered = integrations;

  const requiredAny = options?.requiredAnyScopes?.filter((s) => s.trim().length > 0) ?? [];
  const matchesRequiredScope = (scopes: string | null): "yes" | "no" | "unknown" => {
    if (requiredAny.length === 0) return "yes";
    if (!scopes) return "unknown";
    return requiredAny.some((req) => hasM365Scope(scopes, req)) ? "yes" : "no";
  };

  const matched: ActiveM365AccessTokenCandidate[] = [];
  const unknown: ActiveM365AccessTokenCandidate[] = [];

  for (const integration of ordered) {
    if (!integration.accessToken) continue;

    let accessToken: string;
    try {
      accessToken = decryptToken(integration.accessToken);
    } catch {
      console.warn(
        JSON.stringify({
          event: "m365_token_outcome",
          outcome: "decrypt_failed",
          integrationId: integration.id,
          userAzureOid: integration.userObjectId ?? null,
        }),
      );
      continue;
    }

    const expiresSoon =
      integration.tokenExpiresAt != null &&
      integration.tokenExpiresAt.getTime() < Date.now() + 60_000;

    let finalToken = accessToken;
    let resolvedScopes = integration.grantedScopes ?? extractScopesFromJwt(accessToken);

    if (expiresSoon) {
      if (!integration.refreshToken) {
        await prisma.externalIntegration.update({
          where: { id: integration.id },
          data: { status: "error" },
        });
        continue;
      }

      try {
        const refreshToken = decryptToken(integration.refreshToken);
        const refreshed = await refreshM365AccessToken(refreshToken, integration.grantedScopes);
        resolvedScopes =
          refreshed.scope ?? extractScopesFromJwt(refreshed.accessToken) ?? integration.grantedScopes;
        await prisma.externalIntegration.update({
          where: { id: integration.id },
          data: {
            accessToken: encryptToken(refreshed.accessToken),
            refreshToken: refreshed.refreshToken
              ? encryptToken(refreshed.refreshToken)
              : integration.refreshToken,
            tokenExpiresAt: refreshed.expiresAt,
            grantedScopes: resolvedScopes,
            status: "active",
          },
        });
        finalToken = refreshed.accessToken;
      } catch (error) {
        console.warn(
          JSON.stringify({
            event: "m365_token_outcome",
            outcome: "refresh_failed",
            integrationId: integration.id,
            userAzureOid: integration.userObjectId ?? null,
            reason: error instanceof Error ? error.message.slice(0, 160) : "unknown",
          }),
        );
        continue;
      }
    }

    const candidate: ActiveM365AccessTokenCandidate = {
      accessToken: finalToken,
      integrationId: integration.id,
      userObjectId: integration.userObjectId ?? null,
      grantedScopes: resolvedScopes,
      isPreferredUser: true,
    };

    const scopeMatch = matchesRequiredScope(resolvedScopes);
    if (scopeMatch === "yes") {
      matched.push(candidate);
    } else if (scopeMatch === "unknown") {
      unknown.push(candidate);
    }
  }

  return [...matched, ...unknown];
}

export type IntegrationOwnershipCheck =
  | { ok: true; integrationId: string; userId: string; status: string }
  | { ok: false; status: 403 | 404; error: string };

/**
 * Verify that an `ExternalIntegration` exists and is explicitly owned by `userId`.
 * Must be called before decrypting or using any token referenced by client-supplied `integrationId`.
 */
export async function assertM365IntegrationOwnership(
  integrationId: string,
  userId: string,
): Promise<IntegrationOwnershipCheck> {
  const id = integrationId.trim();
  const scopedUserId = userId.trim();
  if (!id || !scopedUserId) {
    return { ok: false, status: 404, error: "M365 integration not found" };
  }

  const prisma = getPrisma();
  const integration = await prisma.externalIntegration.findUnique({
    where: { id },
    select: { id: true, provider: true, userId: true, status: true },
  });

  if (!integration || integration.provider !== "m365_graph") {
    return { ok: false, status: 404, error: "M365 integration not found" };
  }

  if (!integration.userId || integration.userId !== scopedUserId) {
    return {
      ok: false,
      status: 403,
      error: "Forbidden: M365 integration does not belong to the signed-in user",
    };
  }

  return {
    ok: true,
    integrationId: integration.id,
    userId: integration.userId,
    status: integration.status,
  };
}

/**
 * Load a decrypted access token for a specific ExternalIntegration id.
 * When `options.expectedUserId` is provided (mandatory for all user-triggered callers),
 * ownership is verified BEFORE any token decryption or refresh occurs.
 */
export async function getAccessTokenForIntegration(
  integrationId: string,
  options?: { expectedUserId?: string },
): Promise<string | null> {
  const prisma = getPrisma();
  const integration = await prisma.externalIntegration.findUnique({
    where: { id: integrationId },
  });
  if (
    !integration ||
    integration.provider !== "m365_graph" ||
    integration.status !== "active" ||
    !integration.accessToken
  ) {
    return null;
  }

  if (options?.expectedUserId !== undefined) {
    const expected = options.expectedUserId.trim();
    if (!expected || !integration.userId || integration.userId !== expected) {
      return null;
    }
  }

  const expiresSoon =
    integration.tokenExpiresAt != null &&
    integration.tokenExpiresAt.getTime() < Date.now() + 60_000;

  if (!expiresSoon) {
    try {
      return decryptToken(integration.accessToken);
    } catch {
      return null;
    }
  }

  if (!integration.refreshToken) {
    await prisma.externalIntegration.update({
      where: { id: integration.id },
      data: { status: "error" },
    });
    return null;
  }

  try {
    const refreshToken = decryptToken(integration.refreshToken);
    const refreshed = await refreshM365AccessToken(refreshToken, integration.grantedScopes);
    const resolvedScopes =
      refreshed.scope ?? extractScopesFromJwt(refreshed.accessToken) ?? integration.grantedScopes;
    await prisma.externalIntegration.update({
      where: { id: integration.id },
      data: {
        accessToken: encryptToken(refreshed.accessToken),
        refreshToken: refreshed.refreshToken
          ? encryptToken(refreshed.refreshToken)
          : integration.refreshToken,
        tokenExpiresAt: refreshed.expiresAt,
        grantedScopes: resolvedScopes,
        status: "active",
      },
    });
    return refreshed.accessToken;
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "m365_token_outcome",
        outcome: "refresh_failed",
        integrationId: integration.id,
        userId: integration.userId ?? null,
        reason: error instanceof Error ? error.message.slice(0, 160) : "unknown",
      }),
    );
    return null;
  }
}

/**
 * Correspondence control: keep every real file attachment. Only block file types
 * that are executable / script content (security), plus inline signature images.
 */
const BLOCKED_ATTACHMENT_EXTENSIONS = new Set([
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".com",
  ".scr",
  ".msi",
  ".vbs",
  ".js",
  ".jar",
  ".ps1",
  ".lnk",
]);

export type M365AttachmentMeta = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  contentBytes: string | null;
};

export type M365SkippedAttachment = {
  name: string;
  reason: "inline_image" | "blocked_type" | "not_a_file" | "no_name" | "filing_failed";
};

function fileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

/**
 * Fetch message attachments from Graph. Nothing is dropped silently: inline
 * signature images, executables and non-file items are reported in `skipped`.
 */
export async function fetchM365MessageAttachmentsDetailed(input: {
  integrationId: string;
  userId: string;
  messageId: string;
}): Promise<{ files: M365AttachmentMeta[]; skipped: M365SkippedAttachment[] }> {
  const accessToken = await getAccessTokenForIntegration(input.integrationId, {
    expectedUserId: input.userId,
  });
  if (!accessToken) {
    throw new Error("No active M365 access token for integration");
  }
  const messageId = toGraphRestMessageId(input.messageId);

  const payload = await graphRequest<{
    value?: Array<{
      id?: string;
      name?: string;
      contentType?: string;
      size?: number;
      isInline?: boolean;
      contentBytes?: string;
      "@odata.type"?: string;
    }>;
  }>(
    accessToken,
    `/me/messages/${encodeURIComponent(messageId)}/attachments`,
  );

  const skipped: M365SkippedAttachment[] = [];
  const items: M365AttachmentMeta[] = [];
  for (const item of payload.value ?? []) {
    if (!item.id || !item.name) {
      skipped.push({ name: item.name ?? "(unnamed)", reason: "no_name" });
      continue;
    }
    // File attachments only (itemAttachment / referenceAttachment carry no bytes).
    if (
      item["@odata.type"] &&
      !item["@odata.type"].toLowerCase().includes("fileattachment")
    ) {
      skipped.push({ name: item.name, reason: "not_a_file" });
      continue;
    }
    if (item.isInline) {
      skipped.push({ name: item.name, reason: "inline_image" });
      continue;
    }
    if (BLOCKED_ATTACHMENT_EXTENSIONS.has(fileExtension(item.name))) {
      skipped.push({ name: item.name, reason: "blocked_type" });
      continue;
    }
    items.push({
      id: item.id,
      name: item.name,
      contentType: item.contentType ?? "application/octet-stream",
      size: typeof item.size === "number" ? item.size : 0,
      contentBytes: item.contentBytes ?? null,
    });
  }

  // Graph often omits `contentBytes` on larger attachments. When that happens,
  // our SharePoint upload is skipped (it needs bytes). Re-fetch bytes via
  // `/$value` so filing still lands in SharePoint.
  const needsFill = items.some((row) => !row.contentBytes);
  if (!needsFill) return { files: items, skipped };

  const fillMissingContentBytes = async (
    row: (typeof items)[number],
  ): Promise<(typeof items)[number]> => {
    if (row.contentBytes) return row;
    const url = `${GRAPH_BASE}/me/messages/${encodeURIComponent(
      messageId,
    )}/attachments/${encodeURIComponent(row.id)}/$value`;
    assertTrustedGraphBearerUrl(url);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(GRAPH_BINARY_TIMEOUT_MS),
    });
    if (!response.ok) return row;
    const bytes = await response.arrayBuffer();
    const base64 = Buffer.from(bytes).toString("base64");
    return { ...row, contentBytes: base64 };
  };

  const files = await Promise.all(items.map((row) => fillMissingContentBytes(row)));
  return { files, skipped };
}

/** Stable id of the preserved original message (.eml) inside DocumentRecord. */
export const EML_ATTACHMENT_ID = "__original_message_eml__";

/** Safe file-name stem from a mail subject. */
export function safeFileStem(subject: string | null | undefined): string {
  const cleaned = (subject ?? "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || "Original message";
}

/**
 * Raw RFC-822 source of a message (headers + body + attachments) — the
 * audit-grade original. Returns null when Graph cannot provide it.
 */
export async function fetchM365MessageMimeSource(input: {
  integrationId: string;
  userId: string;
  messageId: string;
}): Promise<Buffer | null> {
  const accessToken = await getAccessTokenForIntegration(input.integrationId, {
    expectedUserId: input.userId,
  });
  if (!accessToken) return null;
  const messageId = toGraphRestMessageId(input.messageId);
  const url = `${GRAPH_BASE}/me/messages/${encodeURIComponent(messageId)}/$value`;
  assertTrustedGraphBearerUrl(url);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GRAPH_BINARY_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  return Buffer.from(await response.arrayBuffer());
}

/** Back-compat wrapper: files only. */
export async function fetchM365MessageAttachments(input: {
  integrationId: string;
  userId: string;
  messageId: string;
}): Promise<M365AttachmentMeta[]> {
  return (await fetchM365MessageAttachmentsDetailed(input)).files;
}

export type CreateM365DraftInput = {
  integrationId: string;
  userId: string;
  toEmail: string;
  toEmails?: string[];
  ccEmails?: string[];
  subject: string;
  bodyHtml: string;
  /** When set, draft is tagged as sent from this opportunity. */
  opportunityName?: string | null;
  /** When set (and no opportunity), draft is tagged as sent from this project. */
  projectName?: string | null;
};

export type CreateM365DraftResult = {
  draftId: string;
  conversationId: string | null;
  webLink: string | null;
  senderEmail: string | null;
  recipientEmails: string[];
  bodyPreview: string | null;
  createdAt: string | null;
};

/**
 * Create a draft message in the connected mailbox Drafts folder.
 * Uses Graph `POST /me/messages` (creates a draft; Graph has no `/me/createMessage`).
 */
export async function createM365DraftEmail(
  input: CreateM365DraftInput,
): Promise<CreateM365DraftResult> {
  const accessToken = await getAccessTokenForIntegration(input.integrationId, {
    expectedUserId: input.userId,
  });
  if (!accessToken) {
    throw new Error("No active M365 access token for integration");
  }

  const toList = [
    ...new Set(
      [
        ...(input.toEmails ?? []),
        ...input.toEmail.split(/[,;\r\n]+/),
      ]
        .map((addr) => addr.trim().toLowerCase())
        .filter((addr) => addr.includes("@")),
    ),
  ];
  const toSet = new Set(toList);
  const ccList = [
    ...new Set(
      (input.ccEmails ?? [])
        .flatMap((entry) => entry.split(/[,;\r\n]+/))
        .map((addr) => addr.trim().toLowerCase())
        .filter((addr) => addr.includes("@") && !toSet.has(addr)),
    ),
  ];

  const created = await graphRequest<{
    id?: string;
    conversationId?: string;
    webLink?: string;
    bodyPreview?: string;
    createdDateTime?: string;
    from?: { emailAddress?: { address?: string } };
    toRecipients?: Array<{ emailAddress?: { address?: string } }>;
    ccRecipients?: Array<{ emailAddress?: { address?: string } }>;
  }>(accessToken, "/me/messages", {
    method: "POST",
    body: JSON.stringify({
      subject: input.subject,
      body: {
        contentType: "HTML",
        content: input.bodyHtml,
      },
      toRecipients: toList.map((address) => ({
        emailAddress: { address },
      })),
      ...(ccList.length > 0
        ? {
            ccRecipients: ccList.map((address) => ({
              emailAddress: { address },
            })),
          }
        : {}),
    }),
  });

  if (!created?.id) {
    throw new Error("Graph did not return a draft message id");
  }

  const opportunityName = input.opportunityName?.trim() || null;
  const projectName = input.projectName?.trim() || null;
  if (opportunityName || projectName) {
    try {
      await applySmartCrmCategories(accessToken, created.id, {
        opportunityName: opportunityName ?? undefined,
        projectName: projectName ?? undefined,
      });
    } catch (error) {
      console.warn(
        "[m365-client] draft category apply failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  let senderEmail =
    created.from?.emailAddress?.address?.trim().toLowerCase() || null;
  if (!senderEmail) {
    const me = await fetchGraphMe(accessToken).catch(() => null);
    senderEmail =
      me?.mail?.trim().toLowerCase() ||
      me?.userPrincipalName?.trim().toLowerCase() ||
      null;
  }

  const graphRecipients = [
    ...(created.toRecipients ?? []),
    ...(created.ccRecipients ?? []),
  ]
    .map((r) => r.emailAddress?.address?.trim().toLowerCase() ?? "")
    .filter(Boolean);

  return {
    draftId: created.id,
    conversationId: created.conversationId?.trim() || null,
    // Prefer compose deeplink — Graph webLink opens read/preview and forces the pencil.
    webLink: outlookDraftComposeHref(created.id),
    senderEmail,
    recipientEmails:
      graphRecipients.length > 0
        ? [...new Set(graphRecipients)]
        : [...toList, ...ccList],
    bodyPreview: created.bodyPreview?.trim() || null,
    createdAt: created.createdDateTime?.trim() || null,
  };
}

/**
 * Open a Graph-created draft in editable compose mode (not read/preview).
 * Graph `webLink` uses `/mail/deeplink/read` and requires the pencil — fails Reply UX.
 */
export function outlookDraftComposeHref(draftId: string): string {
  const id = encodeURIComponent(draftId.trim());
  return `https://outlook.office.com/mail/deeplink/compose/${id}?ItemID=${id}&exvsurl=1`;
}

/**
 * Outlook on the web compose deep link (no Graph / no add-in required).
 */
export function generateOutlookDeepLink(input: {
  toEmail: string;
  ccEmails?: string[];
  subject: string;
  body: string;
}): string {
  const cc = input.ccEmails?.length ? input.ccEmails.join(",") : undefined;
  return outlookComposeHref(input.toEmail, input.subject, input.body, cc);
}
