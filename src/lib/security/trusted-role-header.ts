import { AUTH_ROLE_HEADER, isUserRole } from "@/types/auth";

/** Incoming client identity/role headers that must never be trusted. */
export const UNTRUSTED_IDENTITY_HEADERS = [
  AUTH_ROLE_HEADER, // x-sb-user-role
  "x-smartcrm-role",
  "x-sb-user-id",
  "x-sb-user-email",
  "x-sb-user-name",
  "x-smartcrm-outlook-session",
] as const;

/** Strip spoofable identity/role headers from the inbound request. */
export function stripUntrustedIdentityHeaders(headers: Headers): void {
  for (const name of UNTRUSTED_IDENTITY_HEADERS) {
    headers.delete(name);
  }
}

/**
 * The role header is a server-to-route channel, NOT client input.
 * Proxy calls this on every request: whatever the browser sent is
 * discarded, and the role is rewritten from the verified session token.
 */
export function applyTrustedRoleHeader(
  headers: Headers,
  tokenAccessRole: unknown,
): void {
  stripUntrustedIdentityHeaders(headers);
  if (typeof tokenAccessRole === "string" && isUserRole(tokenAccessRole)) {
    headers.set(AUTH_ROLE_HEADER, tokenAccessRole);
  }
}
