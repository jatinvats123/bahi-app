import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Member } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
import { approvals, connections, invoices, members, shops, user } from "@/lib/db/schema";

/** Two shops on one server. The signed-in person is set here; everything after that is the real route. */
let me: Member | null = null;
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/auth", () => ({ getAuth: async () => ({ api: { getSession: async () => (me ? { user: { id: me.userId, name: me.name, email: me.email } } : null) } }) }));
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), cache: (f: unknown) => f }));

// Loading the whole route graph takes a while the first time.
vi.setConfig({ testTimeout: 60_000 });

const A: Member = { userId: "u_a", name: "Asha", email: "asha@example.com", role: "owner", shopId: "shop_aaaaaaaaaaaaaaaa", onboardingStep: null };
const STAFF: Member = { ...A, userId: "u_s", name: "Sonu", email: "sonu@example.com", role: "staff" };
const B: Member = { userId: "u_b", name: "Babu", email: "babu@example.com", role: "owner", shopId: "shop_bbbbbbbbbbbbbbbb", onboardingStep: null };
const day = new Date().toISOString().slice(0, 10);
let db: Db;

beforeAll(async () => {
  db = await getDb();
  await db.insert(shops).values([A, B].map((p) => ({ id: p.shopId, name: `${p.name} Stores` })));
  await db.insert(user).values([A, STAFF, B].map((p) => ({ id: p.userId, name: p.name, email: p.email })));
  await db.insert(members).values([A, STAFF, B].map((p) => ({ userId: p.userId, shopId: p.shopId, role: p.role })));
  await db.insert(connections).values([A, B].map((p) => ({ workspace: p.shopId, provider: "razorpay", status: "connected" as const })));
  const { asTenant } = await import("@/lib/tenant");
  const { addClient } = await import("@/lib/store/customers");
  const c = await asTenant(A.shopId, () => addClient(db, { name: "Secret Client", email: "secret@example.com" }));
  await db.insert(invoices).values({ id: "INV-A", workspace: A.shopId, customerId: c.id, description: "Kaam", amountPaise: 100_00, issuedOn: day, dueOn: day, status: "sent", referenceId: "ref-a", intentKey: "k-a", provider: "razorpay", providerId: "plink_a" });
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

const get = (url = "http://x/api") => new Request(url);
const post = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body) });
const id = (value: string) => ({ params: Promise.resolve({ id: value }) });

async function heldApproval(shopId: string): Promise<string> {
  const { asTenant } = await import("@/lib/tenant");
  const { getApprovalStore } = await import("@/lib/guardrails/approvals");
  return asTenant(shopId, async () => (await getApprovalStore().create({ runId: null, callId: "c1", via: "bahi", policyId: "link-approval-over-threshold", tool: "razorpay.payment_link.create", client: "Secret Client", amountInr: 80_000, description: "Kaam", channel: "#approvals", explain: null, timeoutMs: 60_000 })).id);
}

describe("shops", () => {
  it("one shop cannot read, change or be billed for another's data", async () => {
    const held = await heldApproval(A.shopId);
    me = A;
    const ledger = await import("@/app/api/ledger/route");
    expect(((await (await ledger.GET(get(), {})).json()) as { invoices: { id: string }[] }).invoices.map((i) => i.id)).toEqual(["INV-A"]);

    me = B;
    const { asTenant } = await import("@/lib/tenant");
    const seen: string[] = [];
    for (const path of ["ledger", "home", "approvals", "brief", "runs", "customers", "people", "export"] as const) {
      const route = (await import(`../src/app/api/${path}/route.ts`)) as { GET: (r: Request, c: unknown) => Promise<Response> };
      const res = await route.GET(get(`http://x/api/${path}?kind=invoices`), {});
      expect(res.status, path).toBe(200);
      seen.push(await res.text());
    }
    expect(seen.join()).not.toMatch(/INV-A|Secret|secret@|Asha|asha@/);
    // Knowing the exact ids does not help, and neither does naming the shop in the request.
    const approve = await import("@/app/api/approvals/[id]/route");
    expect((await approve.POST(post({ decision: "approve", shopId: A.shopId, workspace: A.shopId }), id(held))).status).toBe(404);
    const collections = await import("@/app/api/collections/route");
    expect((await collections.POST(post({ do: "resume", invoiceId: "INV-A" }), id(""))).status).toBe(409);
    await asTenant(B.shopId, async () => {
      const store = await import("@/lib/store/invoices");
      const { listClients } = await import("@/lib/store/customers");
      expect(await store.getInvoice(db, "INV-A")).toBeNull();
      expect(await store.markPaidByOwner(db, "INV-A")).toBeNull();
      expect(await listClients()).toEqual([]);
      // The same address is a known client in A's policy and a stranger in B's.
      const { getIntegrations } = await import("@/lib/integrations");
      await db.insert(connections).values({ workspace: B.shopId, provider: "gmail", status: "connected" }).onConflictDoNothing();
      expect(await getIntegrations().gmail.sendEmail({ to: "secret@example.com", subject: "x", text: "x" })).toMatchObject({ ok: false, error: { policyId: "email-known-clients-only" } });
      expect(await getIntegrations().slack.postOps("x")).toMatchObject({ ok: false, error: { kind: "not_connected" } });
    });
  });

  it("staff cannot approve, change limits or restart after a stop", async () => {
    const held = await heldApproval(A.shopId);
    const approve = await import("@/app/api/approvals/[id]/route");
    const limits = await import("@/app/api/limits/route");
    const stop = await import("@/app/api/stop/route");
    me = STAFF;
    expect((await approve.POST(post({ decision: "approve" }), id(held))).status).toBe(403);
    expect((await limits.POST(post({ approvalInr: 2_00_000, refundInr: 25_000 }), id(""))).status).toBe(403);
    expect((await stop.POST(post({ stopped: false }), id(""))).status).toBe(409);
    expect((await db.select().from(approvals)).find((a) => a.id === held)?.status).toBe("pending");
    me = A;
    expect((await approve.POST(post({ decision: "approve" }), id(held))).status).toBe(200);
    me = null;
    expect((await approve.POST(post({ decision: "approve" }), id(held))).status).toBe(401);
  });

  it("the reply model falls back when it fails, answers nonsense or is unsure", async () => {
    const { replyModel, withFallback } = await import("@/lib/collect/reply-model");
    const usual = { name: "usual", classify: async () => ({ label: "other" as const, confidence: 0.9 }) };
    const answer = (content: string, logprob: number) => async () => Response.json({ choices: [{ message: { content }, logprobs: { content: [{ token: content, logprob }] } }] });
    const ask = async (fetched: () => Promise<Response>) => {
      vi.stubGlobal("fetch", vi.fn(fetched));
      return withFallback(replyModel({ url: "http://small/v1", model: "bahi" }), usual, 0.75).classify("kal bhej dunga");
    };
    expect(await ask(answer("promise", -0.05))).toMatchObject({ label: "promise", by: "small:bahi" });
    for (const broken of [answer("promise", -1), answer("I think promise", -0.01), async () => new Response("no", { status: 500 }), () => Promise.reject(new Error("down"))]) {
      expect(await ask(broken)).toMatchObject({ label: "other", by: "usual" });
    }
  });
});
