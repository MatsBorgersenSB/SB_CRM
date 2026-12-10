import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { getAzureAdClientId } from "@/lib/auth-env";

/** Official Azure Bot Framework v1 OpenID metadata endpoint. */
export const BOT_FRAMEWORK_OPENID_CONFIG_URL =
  "https://login.botframework.com/v1/.well-known/openidconfiguration";

/** Official Azure Bot Framework Connector token issuer. */
export const BOT_FRAMEWORK_ISSUER = "https://api.botframework.com";

const ALLOWED_JWKS_HOSTS = new Set([
  "login.botframework.com",
  "login.microsoftonline.com",
]);

const OPENID_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const ALLOWED_ALGORITHMS = ["RS256", "RS384", "RS512"] as const;

type CachedOpenIdConfig = {
  jwksUri: string;
  fetchedAt: number;
};

let cachedOpenIdConfig: CachedOpenIdConfig | null = null;
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Reset module-scope caches (for unit tests). */
export function resetBotFrameworkAuthCache(): void {
  cachedOpenIdConfig = null;
  jwksCache.clear();
}

/**
 * Resolve the Microsoft App ID expected as the `aud` claim on Bot Framework tokens.
 * Prefers dedicated Bot env vars (`MICROSOFT_APP_ID`, `TEAMS_BOT_APP_ID`, `AZURE_BOT_APP_ID`),
 * falling back to `getAzureAdClientId()`. Returns `null` (fail closed) if unset in production.
 */
export function resolveBotMicrosoftAppId(): string | null {
  const dedicated =
    process.env.MICROSOFT_APP_ID?.trim() ||
    process.env.TEAMS_BOT_APP_ID?.trim() ||
    process.env.AZURE_BOT_APP_ID?.trim() ||
    "";
  if (dedicated) return dedicated;

  try {
    const clientId = getAzureAdClientId().trim();
    return clientId || null;
  } catch {
    return null;
  }
}

export function isAllowedBotJwksUri(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_JWKS_HOSTS.has(host) || host.endsWith(".botframework.com");
  } catch {
    return false;
  }
}

/**
 * Fetch and cache the Bot Framework OpenID configuration `jwks_uri`, then return a
 * module-scope cached `createRemoteJWKSet` instance.
 */
export async function resolveBotFrameworkJwks(options?: {
  fetchFn?: typeof fetch;
  forceRefresh?: boolean;
}): Promise<ReturnType<typeof createRemoteJWKSet>> {
  const now = Date.now();
  if (
    options?.forceRefresh ||
    !cachedOpenIdConfig ||
    now - cachedOpenIdConfig.fetchedAt > OPENID_CACHE_TTL_MS
  ) {
    const fetchImpl = options?.fetchFn ?? fetch;
    const response = await fetchImpl(BOT_FRAMEWORK_OPENID_CONFIG_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      throw new Error(
        `Bot Framework OpenID metadata fetch failed (${response.status})`,
      );
    }
    const metadata = (await response.json()) as { jwks_uri?: unknown };
    const jwksUri =
      typeof metadata.jwks_uri === "string" ? metadata.jwks_uri.trim() : "";
    if (!jwksUri || !isAllowedBotJwksUri(jwksUri)) {
      throw new Error("Bot Framework OpenID metadata returned an untrusted jwks_uri");
    }
    cachedOpenIdConfig = { jwksUri, fetchedAt: now };
  }

  let jwks = jwksCache.get(cachedOpenIdConfig.jwksUri);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(cachedOpenIdConfig.jwksUri));
    jwksCache.set(cachedOpenIdConfig.jwksUri, jwks);
  }
  return jwks;
}

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.trim().match(/^Bearer\s+(\S+)$/i);
  return match?.[1]?.trim() || null;
}

export type BotFrameworkJwtVerifyResult =
  | { ok: true; payload: JWTPayload }
  | { ok: false; status: 401 | 503; error: string };

/**
 * Verify an Azure Bot Framework Connector Bearer JWT:
 * - Signature against Bot Framework OpenID/JWKS metadata
 * - `iss` === `https://api.botframework.com`
 * - `aud` === Microsoft App ID
 * - `exp` present and not expired (`nbf` honored by jose)
 * - Asymmetric RSA algorithms only (prevents alg:none / HS256 confusion)
 */
export async function verifyBotFrameworkJwt(input: {
  authorizationHeader: string | null;
  expectedAppId?: string | null;
  jwks?: Parameters<typeof jwtVerify>[1];
  fetchFn?: typeof fetch;
}): Promise<BotFrameworkJwtVerifyResult> {
  const appId =
    input.expectedAppId !== undefined
      ? input.expectedAppId?.trim() || null
      : resolveBotMicrosoftAppId();
  if (!appId) {
    return {
      ok: false,
      status: 503,
      error: "Teams bot Microsoft App ID is not configured",
    };
  }

  const token = extractBearerToken(input.authorizationHeader);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Missing or invalid Bot Framework Authorization Bearer token",
    };
  }

  try {
    const keySource =
      input.jwks ?? (await resolveBotFrameworkJwks({ fetchFn: input.fetchFn }));
    const { payload } = await jwtVerify(token, keySource, {
      issuer: BOT_FRAMEWORK_ISSUER,
      audience: appId,
      algorithms: [...ALLOWED_ALGORITHMS],
      clockTolerance: 60,
    });

    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
      return {
        ok: false,
        status: 401,
        error: "Bot Framework token is missing required expiration claim",
      };
    }

    return { ok: true, payload };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("OpenID metadata")
    ) {
      return {
        ok: false,
        status: 503,
        error: "Unable to load Bot Framework signing keys",
      };
    }
    return {
      ok: false,
      status: 401,
      error: "Invalid or expired Bot Framework bearer token",
    };
  }
}

/**
 * Optional Bot Framework `serviceurl` claim binding check:
 * when the JWT carries `serviceurl` and the activity carries `serviceUrl`, they must match.
 */
export function verifyBotServiceUrlMatch(
  payload: JWTPayload,
  activityServiceUrl: string | undefined | null,
): boolean {
  const tokenServiceUrl =
    typeof payload.serviceurl === "string"
      ? payload.serviceurl.trim().replace(/\/+$/, "").toLowerCase()
      : "";
  const bodyServiceUrl =
    typeof activityServiceUrl === "string"
      ? activityServiceUrl.trim().replace(/\/+$/, "").toLowerCase()
      : "";
  if (!tokenServiceUrl || !bodyServiceUrl) return true;
  return tokenServiceUrl === bodyServiceUrl;
}
