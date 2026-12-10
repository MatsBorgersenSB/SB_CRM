import { NextResponse, type NextRequest } from "next/server";
import {
  authCookieOptions,
  consumeOutlookBridgeToken,
  isAllowedBridgeRequestOrigin,
  isSecureAuthCookies,
  mintSessionTokenFromBridge,
  sessionCookieName,
} from "@/lib/outlook-dialog-bridge";
import { authTrace } from "@/lib/auth-debug";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Task pane claims the single-use dialog bridge token and receives an
 * HttpOnly, Secure, SameSite=None (Partitioned) session cookie in the
 * iframe cookie partition. Never returns a raw session JWT in JSON.
 */
export async function POST(req: NextRequest) {
  if (!isAllowedBridgeRequestOrigin(req)) {
    authTrace("outlook.dialog-bridge.claim.forbidden-origin", {
      origin: req.headers.get("origin"),
      referer: req.headers.get("referer"),
    });
    return NextResponse.json(
      { error: "Forbidden request origin", code: "INVALID_ORIGIN" },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  let bridgeToken = "";
  try {
    const body = (await req.json()) as { bridgeToken?: string };
    bridgeToken = body.bridgeToken?.trim() || "";
  } catch {
    bridgeToken = "";
  }

  if (!bridgeToken) {
    return NextResponse.json(
      { error: "Missing bridgeToken", code: "BRIDGE_REQUIRED" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const consumed = await consumeOutlookBridgeToken(bridgeToken);
  if (!consumed.ok) {
    authTrace("outlook.dialog-bridge.claim.rejected", {
      reason: consumed.reason,
    });
    if (consumed.reason === "store_error") {
      return NextResponse.json(
        {
          error: "Bridge verification store unavailable",
          code: "BRIDGE_UNAVAILABLE",
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    return NextResponse.json(
      {
        error: "Invalid, expired, or already-used bridge token",
        code:
          consumed.reason === "replayed" ? "BRIDGE_REPLAYED" : "BRIDGE_INVALID",
      },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const bridge = consumed.payload;
  const secure = isSecureAuthCookies();
  const { token: sessionJwt, maxAge } = await mintSessionTokenFromBridge(bridge);
  const cookieName = sessionCookieName(secure);

  const response = NextResponse.json(
    {
      ok: true,
      user: {
        email: bridge.email,
        name: typeof bridge.name === "string" ? bridge.name : null,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );

  response.cookies.set(cookieName, sessionJwt, {
    ...authCookieOptions(secure),
    maxAge,
  });

  authTrace("outlook.dialog-bridge.claim.ok", {
    email: typeof bridge.email === "string" ? bridge.email : null,
    cookieName,
    sameSite: authCookieOptions(secure).sameSite,
    partitioned: Boolean(authCookieOptions(secure).partitioned),
  });

  return response;
}
