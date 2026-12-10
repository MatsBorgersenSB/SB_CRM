/** Shared Azure AD / Auth.js env helpers — safe for Edge middleware. */

function env(...keys: string[]): string {
  for (const key of keys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return "";
}

/**
 * True during `next build` page-data / compile / export phases.
 * Runtime request handling must still fail closed; build must not crash when
 * Preview/Production secrets are not injected into the build workers.
 *
 * `npm_lifecycle_event === "build"` covers Turbopack page-data workers that
 * sometimes omit `NEXT_PHASE`.
 */
export function isNextProductionBuild(): boolean {
  const phase = process.env.NEXT_PHASE?.trim();
  if (phase === "phase-production-build" || phase === "phase-export") return true;
  return process.env.npm_lifecycle_event === "build";
}

/**
 * Local/dev-only client ID fallback so provider init can run without Vercel env.
 * Never used when NODE_ENV === "production".
 */
const FALLBACK_AZURE_AD_CLIENT_ID = "5423dfce-1efa-4ddf-a567-28c201b5c29f";

export function getAzureAdClientId(): string {
  const configured = env(
    "AZURE_AD_CLIENT_ID",
    "AZURE_CLIENT_ID",
    "AUTH_MICROSOFT_ENTRA_ID_ID",
    // Legacy / misnamed Vercel keys (older Outlook plugin deploys)
    "SMARTCRM_AZURE_CLIENT_ID",
  );
  if (configured) return configured;

  if (process.env.NODE_ENV === "production" && !isNextProductionBuild()) {
    throw new Error(
      "AZURE_AD_CLIENT_ID is required in production (no hardcoded client ID fallback).",
    );
  }

  return FALLBACK_AZURE_AD_CLIENT_ID;
}

/**
 * Client secret must come from env — never hardcode in source (git leak risk).
 * Returns "" only if unset; caller must not throw on empty.
 */
export function getAzureAdClientSecret(): string {
  return env(
    "AZURE_AD_CLIENT_SECRET",
    "AZURE_CLIENT_SECRET",
    "AUTH_MICROSOFT_ENTRA_ID_SECRET",
    // Legacy / misnamed Vercel keys (older Outlook plugin deploys)
    "SMARTCRM_AZURE_APP_SECRET",
    "SMARTCRM_AZURE_CLIENT_SECRET",
  );
}

const MULTI_TENANT_ALIASES = new Set(["organizations", "common", "consumers"]);
const LOCAL_DEV_AUTH_SECRET = "smartcrm-local-dev-secret";

export function isMultiTenantAlias(tenantId: string): boolean {
  return MULTI_TENANT_ALIASES.has(tenantId.trim().toLowerCase());
}

/**
 * Returns the explicitly configured single-tenant Entra ID (or null if unset
 * or set to a multi-tenant alias like "organizations" / "common" / "consumers").
 */
export function getPinnedAzureAdTenantId(): string | null {
  const configured = env(
    "AZURE_AD_TENANT_ID",
    "AZURE_TENANT_ID",
    "AUTH_MICROSOFT_ENTRA_ID_TENANT_ID",
    "SMARTCRM_AZURE_TENANT_ID",
  );
  if (!configured || isMultiTenantAlias(configured)) return null;
  return configured;
}

export function getAzureAdAppIdUri(): string {
  return env("AZURE_AD_APP_ID_URI", "TEAMS_SSO_APP_ID_URI");
}

export function getAzureAdTenantId(): string {
  const configured = env(
    "AZURE_AD_TENANT_ID",
    "AZURE_TENANT_ID",
    "AUTH_MICROSOFT_ENTRA_ID_TENANT_ID",
    "SMARTCRM_AZURE_TENANT_ID",
  );

  if (process.env.NODE_ENV === "production" && !isNextProductionBuild()) {
    if (!configured || isMultiTenantAlias(configured)) {
      throw new Error(
        "AZURE_AD_TENANT_ID is required in production and must be a single-tenant ID (refusing organizations/common/consumers).",
      );
    }
    return configured;
  }

  if (configured && !isMultiTenantAlias(configured)) return configured;
  if (configured) return configured;

  // Local/dev / build-time only — production runtime must pin a single Entra tenant.
  return "organizations";
}

/**
 * Prefer NEXTAUTH_SECRET, then AUTH_SECRET.
 * Production fails closed when unset or set to the local-dev placeholder;
 * local/dev uses a fixed non-production secret.
 */
export function resolveAuthSecret(): string {
  const configured =
    process.env.NEXTAUTH_SECRET?.trim() || process.env.AUTH_SECRET?.trim();

  if (process.env.NODE_ENV === "production" && !isNextProductionBuild()) {
    if (!configured || configured === LOCAL_DEV_AUTH_SECRET) {
      throw new Error(
        "AUTH_SECRET or NEXTAUTH_SECRET is required in production (ephemeral secrets are disabled).",
      );
    }
    return configured;
  }

  if (configured) return configured;

  return LOCAL_DEV_AUTH_SECRET;
}

/** Runtime presence check — never logs secret values. */
export function logAuthEnvPresence(): void {
  if (process.env.AUTH_TRACE !== "1") return;
  console.log("[NextAuth] env presence", {
    NEXTAUTH_SECRET: Boolean(process.env.NEXTAUTH_SECRET?.trim()),
    AUTH_SECRET: Boolean(process.env.AUTH_SECRET?.trim()),
    AUTH_URL: Boolean(process.env.AUTH_URL?.trim()),
    NEXTAUTH_URL: Boolean(process.env.NEXTAUTH_URL?.trim()),
    AZURE_AD_CLIENT_ID: Boolean(process.env.AZURE_AD_CLIENT_ID?.trim()),
    AZURE_AD_CLIENT_SECRET: Boolean(process.env.AZURE_AD_CLIENT_SECRET?.trim()),
    AZURE_AD_TENANT_ID: process.env.AZURE_AD_TENANT_ID?.trim() || "(fallback organizations)",
  });
}
