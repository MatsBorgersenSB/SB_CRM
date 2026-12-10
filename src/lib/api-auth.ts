import type { UserRole } from "@/types/auth";
import { AUTH_ROLE_HEADER } from "@/types/auth";

export { AUTH_ROLE_HEADER };

/**
 * Fail-closed default when neither header nor session role is available.
 * Maps to enterprise Role `REP` via `toEnterpriseRole` — never superuser/admin.
 *
 * @deprecated Prefer `requireSessionActor()` — role headers are untrusted.
 */
export const UNAUTHENTICATED_DEFAULT_ROLE: UserRole = "engineer";

/**
 * @deprecated Removed. Use `requireSessionActor()` from
 * `@/lib/security/session-actor`. Header-only role reads are forbidden.
 */
export function getRequestRole(_request: Request): never {
  throw new Error(
    "getRequestRole() is removed. Use requireSessionActor() — never trust role headers.",
  );
}

/**
 * @deprecated Removed. Use `requireSessionActor()` from
 * `@/lib/security/session-actor`. Header-preferred role resolution is forbidden.
 */
export async function resolveRequestRole(_request: Request): Promise<never> {
  throw new Error(
    "resolveRequestRole() is removed. Use requireSessionActor() — never trust role headers.",
  );
}

/** Browser/API fetch headers that carry the active access tier (UI hint only). */
export function withAuthRoleHeaders(
  role: UserRole,
  headers: HeadersInit = {},
): HeadersInit {
  return {
    ...headers,
    [AUTH_ROLE_HEADER]: role,
  };
}
