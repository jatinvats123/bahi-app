import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

/**
 * The owner's console on a public server. With OWNER_PASSWORD set, every page and API needs it
 * (HTTP Basic, any user name) except the visitor demo, the signed payment webhook and the health
 * check. Without it (your own laptop) nothing changes.
 */

const OPEN = [/^\/live$/, /^\/api\/guest\//, /^\/api\/webhooks\//, /^\/api\/healthz$/];

function passwordOk(header: string | null, password: string): boolean {
  if (!header?.startsWith("Basic ")) return false;
  const given = Buffer.from(header.slice(6), "base64").toString("utf8").split(":").slice(1).join(":");
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(given), hash(password));
}

/** Browsers send Basic credentials on cross-site requests too, so another site must not be able to post here. */
function crossSite(request: NextRequest): boolean {
  if (request.method === "GET" || request.method === "HEAD") return false;
  const site = request.headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.delete("x-bahi-guest");
  if (OPEN.some((re) => re.test(pathname))) {
    if (pathname === "/live") headers.set("x-bahi-guest", "1");
    return NextResponse.next({ request: { headers } });
  }
  if (crossSite(request)) return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });

  const password = process.env.OWNER_PASSWORD?.trim();
  if (!password || passwordOk(request.headers.get("authorization"), password)) return NextResponse.next({ request: { headers } });
  // A visitor who opens the bare address gets the demo, not a password box. The owner signs in at /ledger.
  if (pathname === "/" && process.env.LIVE_GUEST?.trim() === "1") return NextResponse.redirect(new URL("/live", request.url));
  return new NextResponse("Bahi: owner password needed", { status: 401, headers: { "www-authenticate": 'Basic realm="Bahi", charset="UTF-8"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
