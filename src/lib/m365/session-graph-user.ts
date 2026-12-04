import { decode } from "next-auth/jwt";
import { auth } from "@/lib/auth";
import { resolveAuthSecret } from "@/lib/auth-env";
import {
  isSecureAuthCookies,
  OUTLOOK_SESSION_HEADER,
  sessionCookieName,
} from "@/lib/outlook-dialog-bridge";

export type VerifiedSessionUser = {
  azureOid: string;
  email: string | null;
  name: string | null;
};

/**
 * Resolve the signed-in user's Entra object id for Graph token binding.
 */
export async function getSessionAzureOid(request?: Request): Promise<string | undefined> {
  const user = await getVerifiedSessionUser(request);
  return user?.azureOid;
}

/**
 * Resolve verified signed-in identity (`azureOid`, `email`, `name`).
 * Checks Auth.js session first, then decodes `x-smartcrm-outlook-session` when present.
 * Returns `null` when no verified Entra object id exists (fail-closed for calendar routes).
 */
export async function getVerifiedSessionUser(
  request?: Request,
): Promise<VerifiedSessionUser | null> {
  try {
    const session = await auth();
    const oid = session?.azureOid?.trim();
    if (oid) {
      return {
        azureOid: oid,
        email: session?.user?.email?.trim().toLowerCase() || null,
        name: session?.user?.name?.trim() || null,
      };
    }
  } catch {
    /* fall through to explicit header decode if available */
  }

  const headerToken = request?.headers.get(OUTLOOK_SESSION_HEADER)?.trim();
  if (!headerToken) return null;

  try {
    const secret = resolveAuthSecret();
    const secure = isSecureAuthCookies();
    const decoded =
      (await decode({ token: headerToken, secret, salt: sessionCookieName(secure) })) ??
      (await decode({ token: headerToken, secret, salt: sessionCookieName(!secure) }));
    const oid = typeof decoded?.azureOid === "string" ? decoded.azureOid.trim() : "";
    if (!oid) return null;
    return {
      azureOid: oid,
      email: typeof decoded?.email === "string" ? decoded.email.trim().toLowerCase() : null,
      name: typeof decoded?.name === "string" ? decoded.name.trim() : null,
    };
  } catch {
    return null;
  }
}
