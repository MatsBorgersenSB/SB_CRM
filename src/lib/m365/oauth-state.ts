import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { resolveAuthSecret } from "@/lib/auth-env";
import { getPrisma } from "@/lib/prisma";

export const M365_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export type M365OAuthActorIdentity = {
  userId: string;
  azureOid: string | null;
  email?: string;
};

export type M365OAuthConsumeStatus =
  | "consumed"
  | "mismatch"
  | "already_consumed"
  | "expired"
  | "not_found";

export interface M365OAuthStateStore {
  create(input: {
    stateHash: string;
    userId: string;
    azureOid: string | null;
    expiresAt: Date;
  }): Promise<void>;
  consume(input: {
    stateHash: string;
    userId: string;
    azureOid: string | null;
    now: Date;
  }): Promise<M365OAuthConsumeStatus>;
}

function normalizeOid(oid: string | null | undefined): string | null {
  const trimmed = oid?.trim().toLowerCase() ?? "";
  return trimmed || null;
}

export function hashM365OAuthState(state: string): string {
  return createHash("sha256").update(state, "utf8").digest("hex");
}

function signStateNonce(nonce: string, userId: string, azureOid: string | null): string {
  const secret = resolveAuthSecret();
  return createHmac("sha256", secret)
    .update(`smartcrm:m365-oauth-state:v1:${nonce}:${userId}:${azureOid ?? ""}`, "utf8")
    .digest("base64url");
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export const prismaM365OAuthStateStore: M365OAuthStateStore = {
  async create(input) {
    const prisma = getPrisma();
    await prisma.m365OAuthState.create({
      data: {
        stateHash: input.stateHash,
        userId: input.userId,
        azureOid: input.azureOid,
        expiresAt: input.expiresAt,
      },
    });
    // Opportunistic expired-row cleanup — best-effort, never blocks login.
    void prisma.m365OAuthState
      .deleteMany({ where: { expiresAt: { lt: new Date() } } })
      .catch(() => undefined);
  },

  async consume(input): Promise<M365OAuthConsumeStatus> {
    const prisma = getPrisma();
    const updated = await prisma.m365OAuthState.updateMany({
      where: {
        stateHash: input.stateHash,
        userId: input.userId,
        azureOid: input.azureOid,
        consumedAt: null,
        expiresAt: { gt: input.now },
      },
      data: { consumedAt: input.now },
    });

    if (updated.count === 1) {
      return "consumed";
    }

    const row = await prisma.m365OAuthState.findUnique({
      where: { stateHash: input.stateHash },
      select: { userId: true, azureOid: true, consumedAt: true, expiresAt: true },
    });

    if (!row) return "not_found";
    if (row.userId !== input.userId || normalizeOid(row.azureOid) !== input.azureOid) {
      return "mismatch";
    }
    if (row.consumedAt) return "already_consumed";
    if (row.expiresAt <= input.now) return "expired";
    return "already_consumed";
  },
};

/**
 * Issue a single-use M365 OAuth `state` token bound cryptographically (HMAC)
 * and persistently (`m365_oauth_states`) to the initiating user's `userId` and `azureOid`.
 */
export async function issueM365OAuthState(
  actor: M365OAuthActorIdentity,
  options?: {
    store?: M365OAuthStateStore;
    now?: Date;
    ttlMs?: number;
  },
): Promise<{ state: string; expiresAt: Date }> {
  const userId = actor.userId?.trim();
  if (!userId) {
    throw new Error("Cannot issue M365 OAuth state without an authenticated userId");
  }
  const azureOid = normalizeOid(actor.azureOid);
  const nonce = randomBytes(24).toString("hex");
  const sig = signStateNonce(nonce, userId, azureOid);
  const state = `${nonce}.${sig}`;
  const now = options?.now ?? new Date();
  const expiresAt = new Date(now.getTime() + (options?.ttlMs ?? M365_OAUTH_STATE_TTL_MS));
  const store = options?.store ?? prismaM365OAuthStateStore;

  await store.create({
    stateHash: hashM365OAuthState(state),
    userId,
    azureOid,
    expiresAt,
  });

  return { state, expiresAt };
}

export type VerifyM365OAuthStateResult =
  | { ok: true }
  | {
      ok: false;
      status: 400 | 403;
      reason:
        | "missing_state"
        | "cookie_mismatch"
        | "actor_mismatch"
        | "already_consumed"
        | "expired"
        | "not_found";
      error: string;
    };

/**
 * Verify and atomically consume an M365 OAuth callback `state` nonce.
 * Rejects callbacks when the cookie doesn't match, the authenticated session user
 * does not match the initiating `userId`/`azureOid`, or the state was already consumed.
 */
export async function verifyAndConsumeM365OAuthState(input: {
  state: string | null | undefined;
  cookieState: string | null | undefined;
  actor: M365OAuthActorIdentity;
  store?: M365OAuthStateStore;
  now?: Date;
}): Promise<VerifyM365OAuthStateResult> {
  const state = input.state?.trim() ?? "";
  const cookieState = input.cookieState?.trim() ?? "";
  if (!state || !cookieState) {
    return {
      ok: false,
      status: 400,
      reason: "missing_state",
      error: "Missing OAuth state",
    };
  }

  if (!safeEqualString(state, cookieState)) {
    return {
      ok: false,
      status: 400,
      reason: "cookie_mismatch",
      error: "Invalid OAuth state",
    };
  }

  const dotIdx = state.indexOf(".");
  if (dotIdx <= 0 || dotIdx === state.length - 1) {
    return {
      ok: false,
      status: 400,
      reason: "cookie_mismatch",
      error: "Malformed OAuth state",
    };
  }

  const nonce = state.slice(0, dotIdx);
  const sig = state.slice(dotIdx + 1);
  const userId = input.actor.userId?.trim() ?? "";
  const azureOid = normalizeOid(input.actor.azureOid);
  const expectedSig = signStateNonce(nonce, userId, azureOid);

  if (!userId || !safeEqualString(sig, expectedSig)) {
    return {
      ok: false,
      status: 403,
      reason: "actor_mismatch",
      error: "OAuth state does not belong to the signed-in user",
    };
  }

  const store = input.store ?? prismaM365OAuthStateStore;
  const status = await store.consume({
    stateHash: hashM365OAuthState(state),
    userId,
    azureOid,
    now: input.now ?? new Date(),
  });

  switch (status) {
    case "consumed":
      return { ok: true };
    case "mismatch":
      return {
        ok: false,
        status: 403,
        reason: "actor_mismatch",
        error: "OAuth state initiator does not match the signed-in user",
      };
    case "already_consumed":
      return {
        ok: false,
        status: 400,
        reason: "already_consumed",
        error: "OAuth state has already been consumed",
      };
    case "expired":
      return {
        ok: false,
        status: 400,
        reason: "expired",
        error: "OAuth state has expired",
      };
    case "not_found":
    default:
      return {
        ok: false,
        status: 400,
        reason: "not_found",
        error: "Unknown OAuth state",
      };
  }
}

/**
 * Verify that the Microsoft Graph `/me` identity returned for the OAuth code
 * matches the authenticated SmartCRM session actor before persisting tokens.
 */
export function verifyGraphMeMatchesActor(
  me: { id?: string | null; mail?: string | null; userPrincipalName?: string | null },
  actor: { azureOid: string | null; email: string },
): { ok: true } | { ok: false; error: string } {
  const meId = me.id?.trim().toLowerCase() ?? "";
  if (!meId) {
    return { ok: false, error: "Microsoft Graph /me response is missing user id" };
  }

  const actorOid = normalizeOid(actor.azureOid);
  if (actorOid) {
    if (meId !== actorOid) {
      return {
        ok: false,
        error: "Connected Microsoft 365 account does not match your signed-in Entra identity",
      };
    }
    return { ok: true };
  }

  const actorEmail = actor.email.trim().toLowerCase();
  const meMail = me.mail?.trim().toLowerCase() ?? "";
  const meUpn = me.userPrincipalName?.trim().toLowerCase() ?? "";
  if (!actorEmail || (meMail !== actorEmail && meUpn !== actorEmail)) {
    return {
      ok: false,
      error: "Connected Microsoft 365 account email does not match your signed-in SmartCRM user",
    };
  }
  return { ok: true };
}
