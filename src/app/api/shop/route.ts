import { z } from "zod";
import { getSignedIn, shopRoute } from "@/lib/auth/session";
import { toPhone } from "@/lib/books/import";
import { ensureLink } from "@/lib/billing/links";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { formatINR, istDateKey } from "@/lib/format";
import { syncPolicies } from "@/lib/guardrails/sync";
import { getIntegrations } from "@/lib/integrations";
import { listClients } from "@/lib/store/customers";
import { reserveInvoice, updateInvoice } from "@/lib/store/invoices";
import { fillSample } from "@/lib/store/sample";
import { createShop, updateShop } from "@/lib/store/shops";
import { ownerMessage } from "@/lib/swytch/errors";
import { asTenant, tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const blank = z.string().trim().max(80).default("");
const Create = z.object({ do: z.literal("create"), name: z.string().trim().min(2).max(80), phone: blank.refine((p) => !p || toPhone(p) !== null), city: blank, gstin: blank.transform((g) => g.toUpperCase()).refine((g) => !g || GSTIN.test(g)) });
const Sample = z.object({ do: z.literal("sample") });
const Slack = z.string().trim().transform((s) => s.replace(/^#/, "")).pipe(z.string().regex(/^[a-z0-9._-]{1,80}$/));
const Change = z.discriminatedUnion("do", [
  z.object({ do: z.literal("step"), step: z.number().int().min(2).max(4).nullable() }),
  z.object({ do: z.literal("details"), name: z.string().trim().min(2).max(80), slackOps: Slack, slackApprovals: Slack }),
  z.object({ do: z.literal("test_link"), clientId: z.string(), amountInr: z.number().int().min(1).max(1_000) }),
]);

const bad = (error: string, status: number) => Response.json({ error }, { status });

/** POST /api/shop: make a shop (signed in, no shop yet), or change this one. */
export async function POST(request: Request): Promise<Response> {
  if (getEnv().DEMO_PUBLIC) return bad("Public demo mein ye band hai.", 403);
  const body: unknown = await request.json().catch(() => null);
  if (Sample.safeParse(body).success) return sample();
  const create = Create.safeParse(body);
  if (!create.success) return change(new Request(request.url, { method: "POST", body: JSON.stringify(body) }), {});
  const who = await getSignedIn();
  if (!who) return bad("Pehle sign in karein.", 401);
  const { name, phone, city, gstin } = create.data;
  const db = await getDb();
  const id = await createShop(db, who, { name, phone: phone ? toPhone(phone) : null, city, gstin: gstin || null });
  if (!id) return bad("Aap pehle se ek dukaan mein hain.", 409);
  await syncPolicies(db);
  return Response.json({ message: "Dukaan ban gayi." });
}

/** Look around without connecting anything: a shop of one's own, filled with made-up data. */
async function sample(): Promise<Response> {
  const who = await getSignedIn();
  if (!who) return bad("Pehle sign in karein.", 401);
  if (who.member && who.member.role !== "owner") return bad("Ye sirf owner kar sakte hain.", 403);
  const db = await getDb();
  const shopId = who.member?.shopId ?? (await createShop(db, who, { name: "Sample Shop" }));
  if (!shopId || !(await asTenant(shopId, () => fillSample(db), db))) return bad("Is dukaan mein pehle se customers hain, isliye sample data nahi dala.", 409);
  await syncPolicies(db);
  return Response.json({ message: "Sample dukaan taiyaar hai." });
}

const change = shopRoute(async (request) => {
  const parsed = Change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return bad("Kuch jaankari sahi nahi hai.", 400);
  const b = parsed.data;
  const db = tenantDb();
  if (b.do === "step") {
    await updateShop(db, { onboardingStep: b.step });
    return Response.json({ message: "Save ho gaya." });
  }
  if (b.do === "details") {
    await updateShop(db, { name: b.name, slackOps: b.slackOps, slackApprovals: b.slackApprovals });
    return Response.json({ message: "Save ho gaya." });
  }
  // The first link: made straight away, not by the agent, so it cannot be misunderstood. Shared by the owner themselves.
  const client = (await listClients()).find((c) => c.id === b.clientId);
  if (!client) return bad("Ye customer nahi mila.", 404);
  const today = istDateKey(new Date());
  const { row } = await reserveInvoice(db, { client, description: "Test link", amountInr: b.amountInr, issuedOn: today, dueOn: today, intentKey: `first-${client.id}-${b.amountInr}-${today}` });
  if (row.payUrl) return Response.json({ message: "Link taiyaar hai.", payUrl: row.payUrl });
  const r = await ensureLink(getIntegrations().razorpay, { referenceId: row.referenceId, amountPaise: row.amountPaise, currency: row.currency, description: row.description, clientId: client.id, clientName: client.name, clientEmail: client.email, acceptPartial: true }, {}, { mayExist: true });
  if (r.state !== "ready") {
    console.error("[shop] first link failed", r.error.kind, r.error.message);
    return bad(ownerMessage(r.error, "Razorpay"), 409);
  }
  // Reminders stay off: a test bill must not chase a real customer.
  await updateInvoice(db, row.id, { providerId: r.link.id, payUrl: r.link.url, status: "sent", pauseReason: "owner" });
  return Response.json({ message: `The link for ${formatINR(b.amountInr)} is ready.`, payUrl: r.link.url });
}, { ownerOnly: true });
