import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { resolveAuthSecret } from "@/lib/auth-env";
import {
  SMARTCRM_PRODUCTION_ORIGIN,
  isNonCanonicalVercelHost,
} from "@/lib/smartcrm-origin";
import {
  applyTrustedRoleHeader,
  stripUntrustedIdentityHeaders,
} from "@/lib/security/trusted-role-header";

/**
 * Next.js 16 proxy (replaces middleware.ts).
 * Strict auth guard for application pages. Always strips untrusted identity headers
 * and authenticates strictly via HttpOnly Auth.js session cookies (no header JWE bypass
 * or non-secure salt fallback).
 * `/api/teams/bot` is exempted from NextAuth cookie checks here AFTER header stripping,
 * because it authenticates callers via Azure Bot Framework Bearer JWT (`src/lib/m365/teams-bot-auth.ts`).
 * `/api/mcp` is exempted so MCP clients can use Bearer `MCP_API_TOKEN`; the route
 * still requires a session cookie or that bearer (`src/lib/mcp/authorize.ts`).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", pathname);
  // Never trust client-supplied identity/role/session headers.
  stripUntrustedIdentityHeaders(requestHeaders);
  applyTrustedRoleHeader(requestHeaders, undefined);

  // Ghost CRA /static/js chunks (not shipped by this Next app).
  if (pathname.startsWith("/static/")) {
    return new NextResponse(
      "Gone: SmartCRM no longer serves CRA /static assets. Use /outlook-addin.",
      {
        status: 410,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  if (
    pathname.startsWith("/api/cron") ||
    pathname.startsWith("/api/m365/graph-webhook") ||
    pathname === "/api/teams/bot" ||
    pathname.startsWith("/api/teams/bot/") ||
    pathname.startsWith("/api/health") ||
    pathname.startsWith("/api/inngest") ||
    pathname.startsWith("/api/mcp") ||
    pathname.startsWith("/monitoring") ||
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/api/azure-start") ||
    pathname.startsWith("/api/outlook/dialog-bridge") ||
    pathname.startsWith("/auth/signin") ||
    pathname.startsWith("/outlook-addin") ||
    pathname.startsWith("/outlook/") ||
    pathname.startsWith("/teams/") ||
    pathname.startsWith("/meet/") ||
    pathname.startsWith("/api/public/meeting-slots")
  ) {
    return NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  if (
    !pathname.startsWith("/api/") &&
    (request.method === "GET" || request.method === "HEAD") &&
    isNonCanonicalVercelHost(request.nextUrl.hostname)
  ) {
    const canonicalUrl = new URL(
      `${pathname}${request.nextUrl.search}`,
      SMARTCRM_PRODUCTION_ORIGIN,
    );
    return NextResponse.redirect(canonicalUrl);
  }

  const secureCookie =
    request.nextUrl.protocol === "https:" ||
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL === "1";

  const secret = resolveAuthSecret();
  const token = await getToken({
    req: request,
    secret,
    secureCookie,
  });

  if (!token) {
    if (process.env.AUTH_TRACE === "1") {
      console.log(
        "[SmartCRM AuthTrace]",
        JSON.stringify({
          step: "proxy.no_token",
          pathname,
          secureCookie,
          cookieNames: request.cookies
            .getAll()
            .map((c) => c.name)
            .filter((n) => /auth|session/i.test(n)),
        }),
      );
    }

    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Unauthorized", code: "AUTH_REQUIRED" },
        { status: 401 },
      );
    }

    const signInUrl = new URL("/auth/signin", request.nextUrl.origin);
    signInUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(signInUrl);
  }

  // Re-derive role from the verified JWT only (never from client headers).
  applyTrustedRoleHeader(requestHeaders, token.accessRole ?? "engineer");

  return NextResponse.next({
    request: { headers: requestHeaders },
  });
}

export const config = {
  matcher: [
    "/((?!api/auth|api/inngest|monitoring|api/azure-start|api/outlook/dialog-bridge|auth/signin|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
