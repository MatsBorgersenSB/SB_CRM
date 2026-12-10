import { auth } from "@/lib/auth";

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
 * Resolve verified signed-in identity (`azureOid`, `email`, `name`) strictly
 * from the HttpOnly Auth.js session cookie (no header JWE fallback or dual-salt decode).
 * Returns `null` when no verified Entra object id exists (fail-closed for calendar routes).
 */
export async function getVerifiedSessionUser(
  _request?: Request,
): Promise<VerifiedSessionUser | null> {
  void _request;
  try {
    const session = await auth();
    const oid = session?.azureOid?.trim();
    if (!oid) return null;
    return {
      azureOid: oid,
      email: session?.user?.email?.trim().toLowerCase() || null,
      name: session?.user?.name?.trim() || null,
    };
  } catch {
    return null;
  }
}
