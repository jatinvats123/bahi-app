import { z } from "zod";
import { shopRoute } from "@/lib/auth/session";
import { forgetIntegrations } from "@/lib/integrations";
import { shopWrite } from "@/lib/owner-api";
import { connectionMap } from "@/lib/store/connections";
import { connectLink, disconnect, refreshConnections, saveKey } from "@/lib/swytch/connect";
import { PROVIDER_IDS, PROVIDERS } from "@/lib/swytch/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/connections -> what this shop has connected. ?refresh=1 asks Swytchcode (after the sign-in window closes). */
export const GET = shopRoute(async (request) => {
  const map = new URL(request.url).searchParams.get("refresh") === "1" ? await refreshConnections() : await connectionMap();
  return Response.json({ connections: Object.fromEntries(PROVIDER_IDS.map((p) => [p, map.get(p) ?? "none"])) }, { headers: { "cache-control": "no-store" } });
});

const provider = z.enum(PROVIDER_IDS);
const Body = z.discriminatedUnion("do", [
  z.object({ do: z.literal("connect"), provider }),
  z.object({ do: z.literal("disconnect"), provider }),
  z.object({ do: z.literal("key"), provider: z.literal("razorpay"), id: z.string().trim().regex(/^rzp_test_[A-Za-z0-9]{8,40}$/), secret: z.string().trim().regex(/^\S{8,80}$/) }),
]);

/** POST /api/connections -> connect with a one-time link, save a key, or disconnect. Owner only. */
export const POST = shopWrite(
  Body,
  async (b) => {
    const { name } = PROVIDERS[b.provider];
    if (b.do === "connect" && PROVIDERS[b.provider].how === "key") return { ok: false, message: `${name} key se connect hota hai.` };
    const r = await (b.do === "connect" ? connectLink(b.provider) : b.do === "key" ? saveKey(b.provider, b) : disconnect(b.provider));
    forgetIntegrations();
    if (!r.ok) return { ok: false, message: r.message, planLimit: r.planLimit ?? false };
    return { ok: true, message: b.do === "disconnect" ? `${name} hata diya.` : r.connected ? `${name} connect ho gaya.` : `${name} mein sign in karein.`, url: r.url ?? null, connected: r.connected };
  },
  { ownerOnly: true },
);
