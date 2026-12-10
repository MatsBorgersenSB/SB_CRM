import { NextResponse } from "next/server";
import { buildM365AuthorizationUrl } from "@/lib/m365-client";
import { issueM365OAuthState } from "@/lib/m365/oauth-state";
import { requireSessionActor, SessionActorError } from "@/lib/security/session-actor";

const STATE_COOKIE = "smartcrm_m365_oauth_state";
const RETURN_COOKIE = "smartcrm_m365_oauth_return";

function sanitizeReturnTo(raw: string | null): string | null {
  const value = raw?.trim() ?? "";
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  return value.slice(0, 300);
}

/**
 * Start Microsoft 365 Graph OAuth (delegated).
 * Requires an active SmartCRM SSO session so Graph tokens bind to the user.
 * Scopes: Mail + Calendar + SharePoint/Files (see m365OAuthScopes).
 */
export async function GET(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      const origin = new URL(request.url).origin;
      const signIn = new URL("/auth/signin", origin);
      signIn.searchParams.set("callbackUrl", "/api/auth/m365/login");
      return NextResponse.redirect(signIn);
    }
    throw error;
  }

  try {
    const { state } = await issueM365OAuthState(actor);
    const reqUrl = new URL(request.url);
    const prompt = reqUrl.searchParams.get("prompt");
    const returnTo = sanitizeReturnTo(reqUrl.searchParams.get("returnTo"));
    const url = buildM365AuthorizationUrl(state, {
      ...(prompt === "consent" ? { prompt: "consent" as const } : {}),
      loginHint: actor.email || undefined,
    });
    const response = NextResponse.redirect(url);
    const secure =
      process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
    response.cookies.set(STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: 60 * 10,
    });
    if (returnTo) {
      response.cookies.set(RETURN_COOKIE, returnTo, {
        httpOnly: true,
        sameSite: "lax",
        secure,
        path: "/",
        maxAge: 60 * 10,
      });
    }
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "OAuth login failed";
    return NextResponse.json(
      {
        error: "M365 OAuth is not configured",
        detail: message,
        hint: "Set AZURE_AD_CLIENT_ID, AZURE_AD_CLIENT_SECRET, AZURE_AD_TENANT_ID, and NEXT_PUBLIC_APP_URL. Register redirect URI …/api/auth/m365/callback",
      },
      { status: 500 },
    );
  }
}
