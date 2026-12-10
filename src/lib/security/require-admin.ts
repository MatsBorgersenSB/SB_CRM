/**
 * Shared ADMIN gate for administration APIs (FS-013 / [MED-05]).
 * Uses Auth.js + Prisma User.role — never trusts x-smartcrm-role headers.
 */
import { NextResponse } from "next/server";
import {
  requireSessionActor,
  SessionActorError,
  type SessionActor,
} from "@/lib/security/session-actor";

export function isDbAdminActor(actor: SessionActor): boolean {
  return actor.enterpriseRole === "ADMIN";
}

/**
 * Require a verified session actor whose Prisma `User.role` is ADMIN.
 * Returns `{ actor }` or `{ error }` (401 unauthenticated / 403 non-admin).
 */
export async function requireAdminRole(
  _request?: Request,
): Promise<{ actor: SessionActor } | { error: NextResponse }> {
  let actor: SessionActor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return {
        error: NextResponse.json({ error: error.message }, { status: error.status }),
      };
    }
    throw error;
  }

  if (!isDbAdminActor(actor)) {
    return {
      error: NextResponse.json(
        { error: "Forbidden — administration requires ADMIN" },
        { status: 403 },
      ),
    };
  }

  return { actor };
}
