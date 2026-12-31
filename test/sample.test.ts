import { and, eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";
import type { SignedIn } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db/client";
import { connections, customers, decisions, invoices, jobs, members, messages, shops, user } from "@/lib/db/schema";

/** "Explore with sample data": a visitor without a Razorpay account gets a shop to look at, and nothing can leave it. */
let me: Omit<SignedIn, "member"> | null = null;
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/auth", () => ({ getAuth: async () => ({ api: { getSession: async () => (me ? { user: { id: me.userId, name: me.name, email: me.email } } : null) } }) }));
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), cache: (f: unknown) => f }));
vi.setConfig({ testTimeout: 60_000 });

const visitor = (n: number) => ({ userId: `u_v${n}`, name: `Visitor ${n}`, email: `visitor${n}@example.com` });
let db: Db;
beforeAll(async () => {
  db = await getDb();
  await db.insert(user).values([1, 2, 3].map((n) => ({ id: visitor(n).userId, name: visitor(n).name, email: visitor(n).email })));
}, 60_000);

const ask = async (body: unknown) => (await import("@/app/api/shop/route")).POST(new Request("http://x/api/shop", { method: "POST", body: JSON.stringify(body) }));
const shopOf = async (n: number) => (await db.select().from(members).innerJoin(shops, eq(shops.id, members.shopId)).where(eq(members.userId, visitor(n).userId)))[0]!.shops;

it("needs a sign-in", async () => {
  me = null;
  expect((await ask({ do: "sample" })).status).toBe(401);
});

it("one click gives a new person a finished shop with bills, and only once", async () => {
  me = visitor(1);
  const both = await Promise.all([ask({ do: "sample" }), ask({ do: "sample" })]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  const shop = await shopOf(1);
  expect(shop.onboardingStep).toBeNull();
  expect(await db.select().from(invoices).where(eq(invoices.workspace, shop.id))).toHaveLength(8);

  const { asTenant } = await import("@/lib/tenant");
  const { getHome } = await import("@/lib/collect/home");
  const home = await asTenant(shop.id, () => getHome(db));
  expect(home.dueInr).toBe(83_000);
  expect(home.bills.find((b) => b.promised)).toMatchObject({ client: "Verma Sweets", leftInr: 32_000 });
  expect(home.decisions).toHaveLength(1);
  expect(home.replies).toHaveLength(2);
});

it("works from the Razorpay step too, and never on top of real customers", async () => {
  me = visitor(2);
  expect((await ask({ do: "create", name: "Real Shop" })).status).toBe(200);
  expect((await ask({ do: "sample" })).status).toBe(200);
  expect((await shopOf(2)).name).toBe("Real Shop");

  me = visitor(3);
  await ask({ do: "create", name: "Busy Shop" });
  const shop = await shopOf(3);
  const { asTenant } = await import("@/lib/tenant");
  const { addClient } = await import("@/lib/store/customers");
  await asTenant(shop.id, () => addClient(db, { name: "Real Customer" }));
  expect((await ask({ do: "sample" })).status).toBe(409);
  expect(await db.select().from(invoices).where(eq(invoices.workspace, shop.id))).toHaveLength(0);
});

it("sends nothing, also days later and after Gmail and Razorpay are connected", async () => {
  const shop = await shopOf(1);
  const people = await db.select().from(customers).where(eq(customers.workspace, shop.id));
  expect(people.every((c) => c.email === "" && c.phone === null && c.paypalEmail === null)).toBe(true);
  await db.insert(connections).values(["gmail", "razorpay"].map((provider) => ({ workspace: shop.id, provider, status: "connected" as const })));

  const { runDueJobs } = await import("@/lib/jobs");
  const { asTenant } = await import("@/lib/tenant");
  const { getIntegrations } = await import("@/lib/integrations");
  const { previewBulk } = await import("@/lib/collect/bulk");
  // Tuesday 11:00 IST, one and two weeks on: the worker would send reminders then.
  for (const days of [0, 7, 14]) await runDueJobs(db, undefined, new Date(Date.now() + days * 86_400_000));
  const plan = await asTenant(shop.id, () => previewBulk(db, getIntegrations()));
  expect(plan.items.filter((i) => i.what === "send")).toEqual([]);
  expect(await db.select().from(messages).where(eq(messages.workspace, shop.id))).toEqual([]);
  // Nothing looks broken either: no "did not work" card for the visitor.
  expect(await db.select().from(jobs).where(and(eq(jobs.workspace, shop.id), eq(jobs.status, "failed")))).toEqual([]);
  expect((await db.select().from(decisions).where(and(eq(decisions.workspace, shop.id), eq(decisions.kind, "failed_job"))))).toEqual([]);
});
