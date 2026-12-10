import NextAuth, { customFetch } from "next-auth";
import type { NextAuthConfig } from "next-auth";
import AzureAD from "next-auth/providers/azure-ad";
import type { UserRole } from "@/types/auth";
import { isUserRole } from "@/types/auth";
import {
  getAzureAdClientId,
  getAzureAdClientSecret,
  getAzureAdTenantId,
  isNextProductionBuild,
  logAuthEnvPresence,
  resolveAuthSecret,
} from "@/lib/auth-env";
import { authTraceLog, isAuthTraceEnabled } from "@/lib/auth-debug";
import {
  loadAuthUserById,
  resolveOrProvisionAuthUser,
} from "@/lib/auth-user-provision";
import {
  SMARTCRM_PRODUCTION_HOST,
  SMARTCRM_PRODUCTION_ORIGIN,
  resolvePublicAppOrigin,
} from "@/lib/smartcrm-origin";

/**
 * Azure AD / Entra often omits `user.email` on first callback.
 * Fall back to profile claims; never throw on missing/odd types.
 */
function resolveAzureCallbackEmail(
  user?: { email?: string | null } | null,
  profile?: Record<string, unknown> | null,
  fallback?: string | null,
): string {
  try {
    const email = (
      user?.email ||
      (typeof profile?.email === "string" ? profile.email : "") ||
      (profile as { preferred_username?: string } | null | undefined)?.preferred_username ||
      (profile as { upn?: string } | null | undefined)?.upn ||
      (profile as { unique_name?: string } | null | undefined)?.unique_name ||
      fallback ||
      ""
    );
    return String(email).toLowerCase().trim();
  } catch {
    return "";
  }
}

function normalizeAuthBaseUrl(baseUrl: string): string {
  const preferred = resolvePublicAppOrigin();
  const vercelRuntime = process.env.VERCEL === "1" || process.env.NODE_ENV === "production";

  try {
    const parsedBase = new URL(baseUrl);
    const preferredUrl = new URL(preferred);

    if (parsedBase.origin === preferredUrl.origin) {
      return parsedBase.origin;
    }

    const baseIsPreviewVercel =
      parsedBase.hostname.endsWith(".vercel.app") &&
      parsedBase.hostname !== SMARTCRM_PRODUCTION_HOST;
    if (vercelRuntime && baseIsPreviewVercel) {
      console.warn(
        `[NextAuth] Redirect base host ${parsedBase.hostname} is preview/legacy on production runtime; forcing ${SMARTCRM_PRODUCTION_ORIGIN}.`,
      );
      return SMARTCRM_PRODUCTION_ORIGIN;
    }

    if (vercelRuntime && preferredUrl.hostname === SMARTCRM_PRODUCTION_HOST) {
      return preferredUrl.origin;
    }

    return parsedBase.origin;
  } catch {
    return preferred;
  }
}

/**
 * Tenant segment for the issuer path: well-known alias, tenant GUID, or verified domain.
 * Auth.js's `\w+` issuer regex does not match GUIDs/domains, but then falls back to a
 * no-op replace, and `azureDiscoveryFetch` resolves the real segment from the URL —
 * so single-tenant issuers are safe. Single-tenant apps MUST use their tenant GUID;
 * `organizations` makes Entra reject them with invalid_client.
 */
const TENANT_ALIASES = new Set(["common", "organizations", "consumers"]);
const TENANT_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TENANT_DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;

function isValidTenantSegment(segment: string): boolean {
  return (
    TENANT_ALIASES.has(segment) || TENANT_GUID.test(segment) || TENANT_DOMAIN.test(segment)
  );
}

/**
 * Resolves the Entra issuer: AUTH_MICROSOFT_ENTRA_ID_ISSUER / AZURE_AD_ISSUER first,
 * then https://login.microsoftonline.com/${AZURE_AD_TENANT_ID}/v2.0.
 */
function resolveAzureIssuer(): string {
  const explicit =
    process.env.AUTH_MICROSOFT_ENTRA_ID_ISSUER?.trim() ||
    process.env.AZURE_AD_ISSUER?.trim();
  if (explicit) {
    try {
      const url = new URL(explicit);
      const segment = url.pathname.split("/").filter(Boolean)[0] ?? "";
      if (isValidTenantSegment(segment)) {
        return `${url.origin}/${segment}/v2.0`;
      }
      console.warn(
        `[NextAuth] Issuer tenant segment "${segment}" is not a valid tenant id — falling back to AZURE_AD_TENANT_ID.`,
      );
    } catch {
      console.warn("[NextAuth] Invalid AUTH_MICROSOFT_ENTRA_ID_ISSUER — falling back to AZURE_AD_TENANT_ID.");
    }
  }

  const tenant = (
    process.env.AZURE_AD_TENANT_ID ||
    getAzureAdTenantId()
  ).trim();

  const failClosedRuntime =
    process.env.NODE_ENV === "production" && !isNextProductionBuild();

  if (failClosedRuntime && (!tenant || TENANT_ALIASES.has(tenant))) {
    throw new Error(
      "AZURE_AD_TENANT_ID must be a single-tenant GUID/domain in production (not organizations/common).",
    );
  }

  if (isValidTenantSegment(tenant)) {
    return `https://login.microsoftonline.com/${tenant}/v2.0`;
  }

  if (failClosedRuntime) {
    throw new Error(
      `AZURE_AD_TENANT_ID="${tenant}" is not a valid tenant id or domain.`,
    );
  }

  console.warn(
    `[NextAuth] AZURE_AD_TENANT_ID="${tenant}" is not a valid tenant id or domain; using organizations for local/dev/build only.`,
  );
  return "https://login.microsoftonline.com/organizations/v2.0";
}

const azureClientId = process.env.AZURE_AD_CLIENT_ID?.trim() || getAzureAdClientId();
const azureClientSecret =
  process.env.AZURE_AD_CLIENT_SECRET?.trim() || getAzureAdClientSecret();
const azureTenantId = (
  process.env.AZURE_AD_TENANT_ID?.trim() || getAzureAdTenantId()
).trim();
const azureIssuer = resolveAzureIssuer();

if (typeof window === "undefined") {
  logAuthEnvPresence();

  if (!process.env.NEXTAUTH_SECRET?.trim() && !process.env.AUTH_SECRET?.trim()) {
    console.warn(
      "[NextAuth] NEXTAUTH_SECRET/AUTH_SECRET missing — using fallback JWT secret. Set a real secret in Vercel.",
    );
  }

  if (!azureClientSecret) {
    console.error(
      "[NextAuth] AZURE_AD_CLIENT_SECRET is empty at runtime. Set it in Vercel → Settings → Environment Variables, then Redeploy. Do not commit the secret to git.",
    );
  }

  if (isAuthTraceEnabled()) console.log("[NextAuth] Azure issuer configured:", azureIssuer, {
    clientIdPrefix: azureClientId.slice(0, 8),
    tenantId: azureTenantId,
    hasClientSecret: Boolean(azureClientSecret),
  });
}

/**
 * Auth.js v5 Azure/Entra provider defaults to id `microsoft-entra-id`.
 * Force `azure-ad` so signIn("azure-ad") and redirect URI
 * `/api/auth/callback/azure-ad` match Azure app registration.
 */
function mapAzureAdProfile(profile: {
  sub?: string;
  name?: string | null;
  email?: string | null;
  preferred_username?: string | null;
  upn?: string | null;
}) {
  return {
    id: profile.sub || "unknown",
    name: profile.name || profile.preferred_username || "Standard Bio User",
    email: (profile.email || profile.preferred_username || profile.upn || "").toLowerCase(),
    image: null,
  };
}

/**
 * Auth.js Entra provider replaces `{tenantid}` in discovery using config.issuer
 * with a `\w+` regex — that breaks after Microsoft returns a real tenant GUID.
 * Use the tenant segment from the discovery URL being requested instead.
 */
async function azureDiscoveryFetch(
  ...args: Parameters<typeof fetch>
): Promise<Response> {
  const input = args[0];
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname.endsWith(".well-known/openid-configuration")) {
    const response = await fetch(...args);
    const json = (await response.clone().json()) as { issuer?: string };
    const tenantId =
      url.pathname.match(/\/([^/]+)\/v2\.0\//)?.[1] ??
      url.href.match(/microsoftonline\.com\/([^/]+)\/v2\.0/)?.[1] ??
      "organizations";
    const issuer = String(json.issuer ?? "").replace("{tenantid}", tenantId);
    if (isAuthTraceEnabled()) console.log("[NextAuth] Entra discovery issuer rewrite:", { tenantId, issuer });
    return Response.json({ ...json, issuer });
  }
  return fetch(...args);
}

function buildAzureAdProvider() {
  const isProduction = process.env.NODE_ENV === "production";
  const failClosedRuntime = isProduction && !isNextProductionBuild();
  // Never pass undefined — Auth.js treats missing clientId as Configuration error.
  // Hardcoded client id is local/dev only (auth-env throws in production when unset).
  const clientId =
    azureClientId ||
    (failClosedRuntime ? "" : "5423dfce-1efa-4ddf-a567-28c201b5c29f");
  // Secret must stay in env only. Empty string keeps startup alive; sign-in will fail clearly.
  const clientSecret = azureClientSecret || "";
  const tenantId = azureTenantId;
  if (failClosedRuntime && (!tenantId || TENANT_ALIASES.has(tenantId))) {
    throw new Error(
      "AZURE_AD_TENANT_ID must be set to a single tenant in production.",
    );
  }
  const safeTenant =
    tenantId && !TENANT_ALIASES.has(tenantId) ? tenantId : "organizations";
  const issuer =
    azureIssuer || `https://login.microsoftonline.com/${safeTenant}/v2.0`;

  const shared = {
    id: "azure-ad" as const,
    name: "Azure AD",
    // Bypass state/PKCE cookies — Vercel often loses them across Microsoft redirect.
    checks: ["none"] as Array<"pkce" | "state" | "none">,
    // Microsoft Entra prefers POST body client auth; Basic often → invalid_client.
    client: { token_endpoint_auth_method: "client_secret_post" as const },
    authorization: {
      params: {
        scope: "openid profile email User.Read",
      },
    },
    profile: mapAzureAdProfile,
    // Override broken Auth.js discovery tenant substitution (root OAuthCallbackError).
    [customFetch]: azureDiscoveryFetch,
  };

  const provider = AzureAD({
    ...shared,
    clientId: clientId || "missing-client-id",
    clientSecret: clientSecret || "unset-client-secret",
    issuer,
  } as Parameters<typeof AzureAD>[0]);
  if (!provider) {
    throw new Error("AzureAD() returned null/undefined");
  }
  return provider;
}

/**
 * Top-level Auth.js cookies (Safari / Chrome web app + Office Dialog top-level window).
 * Use SameSite=Lax so WebKit Intelligent Tracking Prevention on macOS/iOS never drops
 * callback-url or session-token across Microsoft OAuth top-level redirects.
 * Cross-site Outlook task-pane iframes receive their session via single-use dialog-bridge
 * exchanged into an HttpOnly; Secure; SameSite=None; Partitioned session cookie.
 */
function buildAuthCookies(): NextAuthConfig["cookies"] {
  const secure =
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL === "1" ||
    Boolean(process.env.AUTH_URL?.startsWith("https://")) ||
    Boolean(process.env.NEXTAUTH_URL?.startsWith("https://"));

  if (!secure) return undefined;

  const base = {
    httpOnly: true as const,
    sameSite: "lax" as const,
    path: "/",
    secure: true,
  };

  return {
    sessionToken: {
      name: "__Secure-authjs.session-token",
      options: base,
    },
    callbackUrl: {
      name: "__Secure-authjs.callback-url",
      options: base,
    },
    csrfToken: {
      name: "__Host-authjs.csrf-token",
      options: base,
    },
    pkceCodeVerifier: {
      name: "__Secure-authjs.pkce.code_verifier",
      options: { ...base, maxAge: 60 * 15 },
    },
    state: {
      name: "__Secure-authjs.state",
      options: { ...base, maxAge: 60 * 15 },
    },
    nonce: {
      name: "__Secure-authjs.nonce",
      options: base,
    },
  };
}

const authCookies = buildAuthCookies();
const useSecureCookies = Boolean(authCookies);

/** Shared Auth.js config — JWT only, no Prisma/database adapter. */
export const authOptions: NextAuthConfig = {
  trustHost: true,
  // Must match middleware getToken({ secret }) exactly (including trim).
  secret: resolveAuthSecret(),
  debug: process.env.NODE_ENV !== "production",
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 8,
  },
  useSecureCookies,
  // Keep Auth.js cookie *names*; override SameSite for Office iframe / dialog SSO.
  cookies: authCookies,
  providers: [buildAzureAdProvider()],
  pages: {
    signIn: "/auth/signin",
    error: "/auth/signin",
  },
  logger: {
    error(error) {
      console.error("[NextAuth ERROR]", error);
      authTraceLog(
        "[SmartCRM AuthTrace]",
        JSON.stringify({
          step: "logger.error",
          at: new Date().toISOString(),
          name: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message : String(error),
          cause:
            error instanceof Error && error.cause
              ? String(error.cause)
              : undefined,
        }),
      );
    },
    warn(code) {
      console.warn("[NextAuth WARN]", code);
      authTraceLog(
        "[SmartCRM AuthTrace]",
        JSON.stringify({ step: "logger.warn", at: new Date().toISOString(), code }),
      );
    },
    debug(code, metadata) {
      if (isAuthTraceEnabled()) console.log("[NextAuth DEBUG]", code, metadata);
    },
  },
  events: {
    async signIn(message) {
      authTraceLog(
        "[SmartCRM AuthTrace]",
        JSON.stringify({
          step: "events.signIn",
          at: new Date().toISOString(),
          userEmail: message.user?.email ?? null,
          provider: message.account?.provider ?? null,
          isNewUser: message.isNewUser ?? null,
        }),
      );
    },
    async signOut() {
      authTraceLog(
        "[SmartCRM AuthTrace]",
        JSON.stringify({ step: "events.signOut", at: new Date().toISOString() }),
      );
    },
    async session() {
      // noisy — only log occasionally via debug flag
      if (process.env.AUTH_DEBUG === "1") {
        authTraceLog(
          "[SmartCRM AuthTrace]",
          JSON.stringify({ step: "events.session", at: new Date().toISOString() }),
        );
      }
    },
  },
  callbacks: {
    async redirect({ url, baseUrl }) {
      const safeBaseUrl = normalizeAuthBaseUrl(baseUrl);
      authTraceLog(
        "[SmartCRM AuthTrace]",
        JSON.stringify({
          step: "callback.redirect",
          at: new Date().toISOString(),
          url,
          baseUrl,
          safeBaseUrl,
        }),
      );
      try {
        if (url.startsWith("/")) return `${safeBaseUrl}${url}`;
        const target = new URL(url);
        if (target.origin === safeBaseUrl) return url;
      } catch {
        /* fall through */
      }
      return safeBaseUrl;
    },

    async signIn({ user, account, profile }) {
      try {
        if (
          process.env.NODE_ENV === "production" &&
          (!azureTenantId || TENANT_ALIASES.has(azureTenantId))
        ) {
          console.error("[NextAuth] Refusing sign-in: AZURE_AD_TENANT_ID unset/multi-tenant.");
          return false;
        }

        const profileRecord = profile as Record<string, unknown> | null | undefined;
        const profileTid =
          typeof profileRecord?.tid === "string" ? profileRecord.tid.trim() : "";
        if (
          process.env.NODE_ENV === "production" &&
          profileTid &&
          azureTenantId &&
          profileTid.toLowerCase() !== azureTenantId.toLowerCase()
        ) {
          console.error("[NextAuth] Refusing sign-in: tenant mismatch.", {
            profileTid,
            azureTenantId,
          });
          return false;
        }

        const email = resolveAzureCallbackEmail(user, profileRecord, null);
        if (!email) {
          console.error("[NextAuth] Refusing sign-in: missing email claim.");
          return false;
        }

        const profileOid =
          (typeof profileRecord?.oid === "string" && profileRecord.oid) ||
          (typeof account?.providerAccountId === "string" && account.providerAccountId) ||
          null;

        const provisioned = await resolveOrProvisionAuthUser({
          email,
          name: user?.name ?? null,
          azureOid: profileOid,
        });
        if (!provisioned) {
          console.error("[NextAuth] Refusing sign-in: user revoked or unprovisioned.", {
            email,
          });
          return false;
        }

        authTraceLog(
          "[SmartCRM AuthTrace]",
          JSON.stringify({
            step: "callback.signIn",
            at: new Date().toISOString(),
            provider: account?.provider ?? null,
            userEmail: email,
            userId: provisioned.id,
            accessRole: provisioned.accessRole,
          }),
        );
        return true;
      } catch (error) {
        console.error("[NextAuth Callback Error]", error);
        authTraceLog(
          "[SmartCRM AuthTrace]",
          JSON.stringify({
            step: "callback.signIn.error",
            at: new Date().toISOString(),
            message: error instanceof Error ? error.message : String(error),
          }),
        );
        return false;
      }
    },

    async jwt({ token, account, profile, user, trigger }) {
      try {
        authTraceLog(
          "[SmartCRM AuthTrace]",
          JSON.stringify({
            step: "callback.jwt",
            at: new Date().toISOString(),
            trigger: trigger ?? null,
            provider: account?.provider ?? null,
            userEmail: user?.email ?? null,
            tokenEmail: typeof token.email === "string" ? token.email : null,
            hasAccount: Boolean(account),
          }),
        );

        if (account) {
          // Do NOT store access_token / id_token in the JWT cookie — Entra tokens
          // blow past 4KB and Vercel drops the Set-Cookie → silent logout.
          token.azureAccessTokenExpiresAt = account.expires_at;
          token.azureTenantId = azureTenantId;
          if (account.providerAccountId) {
            token.azureOid = account.providerAccountId;
          }
        }

        const profileRecord = profile as Record<string, unknown> | null | undefined;
        const profileOid =
          (typeof profileRecord?.oid === "string" && profileRecord.oid) ||
          (typeof profileRecord?.sub === "string" && profileRecord.sub) ||
          null;
        if (profileOid) token.azureOid = profileOid;

        const email = resolveAzureCallbackEmail(
          user,
          profileRecord,
          typeof token.email === "string" ? token.email : null,
        );

        if (account || user || trigger === "signIn" || trigger === "update") {
          if (email) {
            const provisioned = await resolveOrProvisionAuthUser({
              email,
              name:
                (typeof user?.name === "string" && user.name) ||
                (typeof token.name === "string" ? token.name : null),
              azureOid:
                typeof token.azureOid === "string" ? token.azureOid : null,
            });
            if (!provisioned) {
              // Mark token unusable — session callback will clear elevated role.
              delete token.userId;
              delete token.userNumericId;
              token.accessRole = "engineer";
              token.email = email;
            } else {
              token.userId = provisioned.id;
              token.userNumericId = provisioned.legacyNumericId ?? undefined;
              token.email = provisioned.email;
              token.accessRole = provisioned.accessRole;
              token.azureOid = provisioned.azureOid ?? token.azureOid;
              if (provisioned.name) token.name = provisioned.name;
            }
          }
        } else if (typeof token.userId === "string") {
          // Refresh persisted role so admin changes take effect without re-login.
          const fresh = await loadAuthUserById(token.userId);
          if (!fresh) {
            delete token.userId;
            delete token.userNumericId;
            token.accessRole = "engineer";
          } else {
            token.accessRole = fresh.accessRole;
            token.userNumericId = fresh.legacyNumericId ?? undefined;
            token.email = fresh.email;
            if (fresh.azureOid) token.azureOid = fresh.azureOid;
            if (fresh.name) token.name = fresh.name;
          }
        } else if (email) {
          token.email = email;
          if (!token.accessRole || !isUserRole(String(token.accessRole))) {
            token.accessRole = "engineer";
          }
        } else if (!token.accessRole) {
          token.accessRole = "engineer";
        }

        if (user?.name && !token.name) token.name = user.name;
        if (typeof token.picture === "string" && token.picture.startsWith("data:")) {
          delete token.picture;
        }
        if (!token.azureTenantId) token.azureTenantId = azureTenantId;
        return token;
      } catch (error) {
        console.error(
          "[NextAuth DEBUG] jwt callback error — returning least-privilege token",
          error instanceof Error ? error.message : String(error),
        );
        authTraceLog(
          "[SmartCRM AuthTrace]",
          JSON.stringify({
            step: "callback.jwt.error",
            at: new Date().toISOString(),
            message: error instanceof Error ? error.message : String(error),
          }),
        );
        token.accessRole = "engineer";
        return token;
      }
    },

    async session({ session, token }) {
      try {
        if (session.user) {
          if (typeof token.userId === "string" && token.userId) {
            session.user.id = token.userId;
          }
          session.user.email =
            (token.email as string | undefined) ?? session.user.email ?? null;
          session.user.name =
            session.user.name ?? (token.name as string | undefined) ?? null;
          session.user.image = null;
          const role = token.accessRole;
          session.user.role =
            typeof role === "string" && isUserRole(role) ? role : "engineer";
        }
        session.userNumericId =
          typeof token.userNumericId === "number" ? token.userNumericId : undefined;
        session.azureTenantId =
          typeof token.azureTenantId === "string" ? token.azureTenantId : azureTenantId;
        session.azureOid =
          typeof token.azureOid === "string" ? token.azureOid : undefined;
        return session;
      } catch (error) {
        console.error(
          "[NextAuth DEBUG] session callback error — returning session as-is",
          error instanceof Error ? error.message : String(error),
        );
        return session;
      }
    },
  },
};

const nextAuth = NextAuth(authOptions);

export const { handlers, auth, signIn, signOut } = nextAuth;
export const { GET, POST } = handlers;
