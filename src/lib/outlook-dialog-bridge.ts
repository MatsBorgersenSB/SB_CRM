import { createHash, randomUUID } from "node:crypto";
import { encode, decode, type JWT } from "next-auth/jwt";
import { resolveAuthSecret } from "@/lib/auth-env";
import { getPrisma } from "@/lib/prisma";
import {
  resolvePublicAppOrigin,
  SMARTCRM_PRODUCTION_ORIGIN,
} from "@/lib/smartcrm-origin";
import type { UserRole } from "@/types/auth";
import { isUserRole } from "@/types/auth";

/** Salt must stay distinct from the Auth.js session cookie salt. */
export const OUTLOOK_BRIDGE_SALT = "smartcrm.outlook-dialog-bridge";

/** Tight single-use bridge token TTL (60 seconds). */
export const OUTLOOK_BRIDGE_MAX_AGE_SEC = 60;

const SESSION_MAX_AGE_SEC = 60 * 60 * 8;

/** Auth.js session cookie name on HTTPS / Vercel. */
export function sessionCookieName(secure: boolean): string {
  return secure ? "__Secure-authjs.session-token" : "authjs.session-token";
}

export function isSecureAuthCookies(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL === "1" ||
    Boolean(process.env.AUTH_URL?.startsWith("https://")) ||
    Boolean(process.env.NEXTAUTH_URL?.startsWith("https://"))
  );
}

export const useSecureAuthCookies = isSecureAuthCookies;

/**
 * Cookie options for Outlook Web task panes (cross-site iframe).
 * SameSite=Lax cookies set in the Office Dialog are invisible to the
 * task-pane iframe on outlook.office.com — HttpOnly; Secure; SameSite=None is required.
 *
 * Partitioned (CHIPS) is required when Chrome/Edge block third-party cookies:
 * without it, Set-Cookie from the claim route is dropped in the Outlook iframe
 * and the user bounces straight back to Sign In after a successful Microsoft SSO.
 */
export function authCookieOptions(secure: boolean) {
  return {
    httpOnly: true as const,
    sameSite: (secure ? "none" : "lax") as "none" | "lax",
    path: "/",
    secure,
    ...(secure ? { partitioned: true as const } : {}),
  };
}

function parseOrigin(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isLocalDevOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/**
 * Strict Origin / Referer validation for `/api/outlook/dialog-bridge*` endpoints.
 * Requires same-origin browser metadata matching an allowed SmartCRM origin.
 */
export function isAllowedBridgeRequestOrigin(req: Request): boolean {
  const nextUrlOrigin =
    "nextUrl" in req &&
    req.nextUrl &&
    typeof (req.nextUrl as { origin?: unknown }).origin === "string"
      ? (req.nextUrl as { origin: string }).origin
      : undefined;
  const requestOrigin = parseOrigin(nextUrlOrigin) ?? parseOrigin(req.url);
  if (!requestOrigin) return false;

  const isProd = process.env.NODE_ENV === "production";
  const allowedOrigins = new Set<string>();
  const candidates = [
    resolvePublicAppOrigin(),
    process.env.AUTH_URL,
    process.env.NEXTAUTH_URL,
    SMARTCRM_PRODUCTION_ORIGIN,
  ];
  for (const candidate of candidates) {
    const origin = parseOrigin(candidate);
    if (!origin) continue;
    if (isProd && !origin.startsWith("https://")) continue;
    allowedOrigins.add(origin);
  }

  if (!isProd && isLocalDevOrigin(requestOrigin)) {
    allowedOrigins.add(requestOrigin);
  }

  if (!allowedOrigins.has(requestOrigin)) {
    return false;
  }

  const rawOrigin = req.headers.get("origin")?.trim() || "";
  const rawReferer = req.headers.get("referer")?.trim() || "";
  if (!rawOrigin && !rawReferer) {
    return false;
  }

  if (rawOrigin) {
    const origin = parseOrigin(rawOrigin);
    if (!origin || origin !== requestOrigin || !allowedOrigins.has(origin)) {
      return false;
    }
  }

  if (rawReferer) {
    const refererOrigin = parseOrigin(rawReferer);
    if (
      !refererOrigin ||
      refererOrigin !== requestOrigin ||
      !allowedOrigins.has(refererOrigin)
    ) {
      return false;
    }
  }

  return true;
}

export interface BridgeJtiStore {
  /**
   * Atomically record a consumed bridge `jti` hash.
   * Returns `true` if newly consumed, `false` if already consumed (replay).
   */
  consume(jtiHash: string, expiresAt: Date): Promise<boolean>;
}

export const prismaBridgeJtiStore: BridgeJtiStore = {
  async consume(jtiHash: string, expiresAt: Date): Promise<boolean> {
    try {
      const prisma = getPrisma();
      await prisma.outlookBridgeJti.create({
        data: { jtiHash, expiresAt },
      });
      // Opportunistic expired-row cleanup — best-effort, never blocks claim.
      void prisma.outlookBridgeJti
        .deleteMany({ where: { expiresAt: { lt: new Date() } } })
        .catch(() => undefined);
      return true;
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "P2002"
      ) {
        return false;
      }
      throw error;
    }
  },
};

export function hashBridgeJti(jti: string): string {
  return createHash("sha256").update(jti).digest("hex");
}

export async function mintOutlookBridgeToken(session: JWT): Promise<string> {
  const secret = resolveAuthSecret();
  const claims: JWT = { ...session };
  const sessionExp = typeof claims.exp === "number" ? claims.exp : undefined;
  delete claims.iat;
  delete claims.exp;
  delete claims.jti;

  const bridgeJti = randomUUID();

  return encode({
    token: {
      ...claims,
      purpose: "outlook-dialog-bridge",
      bridgeJti,
      ...(sessionExp !== undefined ? { sessionExp } : {}),
    },
    secret,
    salt: OUTLOOK_BRIDGE_SALT,
    maxAge: OUTLOOK_BRIDGE_MAX_AGE_SEC,
  });
}

export async function readOutlookBridgeToken(token: string): Promise<JWT | null> {
  const secret = resolveAuthSecret();
  try {
    const payload = await decode({
      token,
      secret,
      salt: OUTLOOK_BRIDGE_SALT,
    });
    if (!payload || payload.purpose !== "outlook-dialog-bridge") return null;

    const jti =
      (typeof payload.bridgeJti === "string" && payload.bridgeJti.trim()) ||
      (typeof payload.jti === "string" && payload.jti.trim()) ||
      "";
    if (jti.length < 16) return null;

    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
      return null;
    }
    if (
      typeof payload.sessionExp === "number" &&
      payload.sessionExp * 1000 <= Date.now()
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

export type ConsumeBridgeResult =
  | { ok: true; payload: JWT }
  | { ok: false; reason: "invalid" | "replayed" | "store_error" };

/**
 * Decode, validate, and atomically consume a single-use Outlook dialog bridge token.
 * Replay attempts fail immediately via primary-key uniqueness in Postgres (`outlook_bridge_jtis`).
 */
export async function consumeOutlookBridgeToken(
  token: string,
  store: BridgeJtiStore = prismaBridgeJtiStore,
): Promise<ConsumeBridgeResult> {
  const payload = await readOutlookBridgeToken(token);
  if (!payload || typeof payload.email !== "string" || !payload.email.trim()) {
    return { ok: false, reason: "invalid" };
  }

  const jti =
    (typeof payload.bridgeJti === "string" && payload.bridgeJti.trim()) ||
    (typeof payload.jti === "string" && payload.jti.trim()) ||
    "";
  if (jti.length < 16) {
    return { ok: false, reason: "invalid" };
  }

  const expiresAt =
    typeof payload.exp === "number"
      ? new Date(payload.exp * 1000)
      : new Date(Date.now() + OUTLOOK_BRIDGE_MAX_AGE_SEC * 1000);

  try {
    const freshlyConsumed = await store.consume(hashBridgeJti(jti), expiresAt);
    if (!freshlyConsumed) {
      return { ok: false, reason: "replayed" };
    }
    return { ok: true, payload };
  } catch (error) {
    console.error(
      "[OutlookDialogBridge] Failed to persist consumed bridge jti (failing closed):",
      error instanceof Error ? error.message : String(error),
    );
    return { ok: false, reason: "store_error" };
  }
}

/** Rebuild a normal Auth.js session JWT from a validated bridge payload. */
export async function mintSessionTokenFromBridge(bridge: JWT): Promise<{
  token: string;
  maxAge: number;
}> {
  const secret = resolveAuthSecret();
  const secure = isSecureAuthCookies();
  const salt = sessionCookieName(secure);

  const originalSessionExp =
    typeof bridge.sessionExp === "number" ? bridge.sessionExp : undefined;
  const maxAge =
    originalSessionExp !== undefined
      ? Math.max(
          60,
          Math.min(
            SESSION_MAX_AGE_SEC,
            Math.floor(originalSessionExp - Date.now() / 1000),
          ),
        )
      : SESSION_MAX_AGE_SEC;

  const sessionClaims: JWT = { ...bridge };
  delete sessionClaims.purpose;
  delete sessionClaims.bridgeJti;
  delete sessionClaims.sessionExp;
  delete sessionClaims.iat;
  delete sessionClaims.exp;
  delete sessionClaims.jti;

  const token = await encode({
    token: sessionClaims,
    secret,
    salt,
    maxAge,
  });

  return { token, maxAge };
}

/** Mint a normal Auth.js session JWT from validated Entra / Teams claims. */
export async function mintSessionTokenFromUserClaims(claims: {
  userId?: string;
  userNumericId?: number | null;
  email: string;
  name?: string | null;
  accessRole?: UserRole | string;
  azureOid?: string | null;
  azureTenantId?: string | null;
}): Promise<string> {
  const email = claims.email.trim().toLowerCase();
  const accessRole: UserRole =
    typeof claims.accessRole === "string" && isUserRole(claims.accessRole)
      ? claims.accessRole
      : "engineer";
  const { token } = await mintSessionTokenFromBridge({
    ...(claims.userId ? { userId: claims.userId } : {}),
    ...(typeof claims.userNumericId === "number"
      ? { userNumericId: claims.userNumericId }
      : {}),
    email,
    name: claims.name?.trim() || email,
    accessRole,
    azureOid: claims.azureOid || undefined,
    azureTenantId: claims.azureTenantId || undefined,
    sub: claims.azureOid || email,
  });
  return token;
}
