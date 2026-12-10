import { NextResponse, type NextRequest } from "next/server";
import { authTrace } from "@/lib/auth-debug";
import {
  resolveTeamsSsoConfig,
  resolveTeamsSsoUser,
  verifyTeamsSsoToken,
} from "@/lib/m365/teams-sso-server";
import {
  authCookieOptions,
  isSecureAuthCookies,
  mintSessionTokenFromUserClaims,
  sessionCookieName,
} from "@/lib/outlook-dialog-bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * FS-018 — exchange a Teams SSO token for a SmartCRM Auth.js session cookie.
 * Silent path: Teams getAuthToken → this route → Set-Cookie.
 *
 * Security (CRIT-06):
 * - Fails closed (503) unless a single-tenant Entra GUID is configured.
 * - Verifies signature via module-scope cached single-tenant JWKS with explicit issuer & audience.
 * - Enforces `tid === tenantId`, `oid`, and `scp` containing `access_as_user`.
 * - Resolves role strictly from active Prisma `User` (rejecting inactive/unprovisioned accounts).
 */
export async function POST(req: NextRequest) {
  let token = "";
  try {
    const body = (await req.json()) as { token?: string };
    token = body.token?.trim() || "";
  } catch {
    token = "";
  }

  if (!token) {
    return NextResponse.json(
      { error: "Missing Teams SSO token" },
      { status: 400 },
    );
  }

  const config = resolveTeamsSsoConfig();
  if (!config) {
    authTrace("teams.sso.misconfigured", {});
    return NextResponse.json(
      { error: "Teams SSO requires single-tenant Azure AD configuration" },
      { status: 503 },
    );
  }

  try {
    const verified = await verifyTeamsSsoToken(token, config);
    if (!verified.ok) {
      authTrace("teams.sso.claims.rejected", { error: verified.error });
      return NextResponse.json(
        { error: verified.error },
        { status: verified.status },
      );
    }

    const resolved = await resolveTeamsSsoUser(verified.claims);
    if (!resolved.ok) {
      authTrace("teams.sso.user.rejected", {
        azureOid: verified.claims.azureOid,
        error: resolved.error,
      });
      return NextResponse.json(
        { error: resolved.error },
        { status: resolved.status },
      );
    }

    const { user } = resolved;
    const sessionJwt = await mintSessionTokenFromUserClaims({
      userId: user.id,
      userNumericId: user.legacyNumericId,
      email: user.email,
      name: user.name,
      accessRole: user.accessRole,
      azureOid: user.azureOid,
      azureTenantId: user.azureTenantId,
    });

    const secure = isSecureAuthCookies();
    const cookieName = sessionCookieName(secure);
    const maxAge = 60 * 60 * 8;

    const response = NextResponse.json(
      {
        ok: true,
        user: { email: user.email, name: user.name },
      },
      { headers: { "Cache-Control": "no-store" } },
    );

    response.cookies.set(cookieName, sessionJwt, {
      ...authCookieOptions(secure),
      maxAge,
    });

    authTrace("teams.sso.ok", {
      email: user.email,
      accessRole: user.accessRole,
      cookieName,
    });
    return response;
  } catch (error) {
    authTrace("teams.sso.invalid", {
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Invalid or expired Teams SSO token" },
      { status: 401 },
    );
  }
}
