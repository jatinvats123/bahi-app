import { NextResponse, type NextRequest } from "next/server";

/**
 * Runs before every page and route. It never decides who someone is: pages and routes do that from
 * the server session (src/lib/auth/session.ts).
 */

/** Browsers send cookies on some cross-site requests too, so another site must not be able to post here. Webhooks carry their own signature. */
function crossSite(request: NextRequest): boolean {
  if (request.method === "GET" || request.method === "HEAD" || request.nextUrl.pathname.startsWith("/api/webhooks/")) return false;
  const site = request.headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}

export function proxy(request: NextRequest) {
  if (crossSite(request)) return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
  const headers = new Headers(request.headers);
  headers.delete("x-bahi-guest");
  // Pages for visitors have no shop navigation.
  const { pathname } = request.nextUrl;
  if (pathname === "/live" || pathname === "/attack" || pathname.startsWith("/receipt/")) headers.set("x-bahi-guest", "1");
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
