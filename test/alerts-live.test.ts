import { beforeEach, expect, it, vi } from "vitest";
import { getDb, type Db } from "@/lib/db/client";
import { alerts, shops } from "@/lib/db/schema";
import { reseedFixtures } from "@/lib/db/seed";
import { deliverAlerts } from "@/lib/guardrails/alert-mail";
import { createIntegrations } from "@/lib/integrations";
import { setStopped } from "@/lib/store/settings";
import type { TransportRequest, TransportResponse } from "@/lib/swytch/transport";
import { FIRST_SHOP, setShopForProcess } from "@/lib/tenant";
import { eq } from "drizzle-orm";

vi.setConfig({ testTimeout: 60_000 });

/** The live runtime with only the Swytchcode program itself replaced. */
const calls = vi.hoisted(() => ({ made: [] as TransportRequest[], answer: (() => ({ ok: false })) as unknown as (r: TransportRequest) => TransportResponse }));
vi.mock("@/lib/swytch/transport", async (real) => ({ ...(await real<object>()), runCli: async (r: TransportRequest) => (calls.made.push(r), calls.answer(r)) }));

const blocked = (policyId: string): TransportResponse => ({ ok: false, stderr: "", error: { kind: "policy_blocked", policyId, message: `blocked by policy "${policyId}": Not allowed.`, exitCode: 6 } });
const io = createIntegrations("live");
let db: Db;

beforeEach(async () => {
  db = await getDb();
  await reseedFixtures(db, new Date("2026-09-25T06:00:00Z"));
  await db.update(shops).set({ email: "asha@shop.example" }).where(eq(shops.id, FIRST_SHOP));
  await db.delete(alerts);
  await setShopForProcess(FIRST_SHOP, db);
  await setStopped(db, false, "test");
  calls.made = [];
}, 60_000);

it("a block by the real runtime is written down, and the email is one Swytchcode Gmail call to the owner, also during a stop", async () => {
  calls.answer = (r) => (r.tool === "gmail.user.send.create1" ? { ok: true, stderr: "", data: { id: "g1", threadId: "t1" } } : blocked("block-refund-over-limit"));
  await io.razorpay.refund("pay_x", { amountPaise: 90_000_00, reason: "x" });
  await setStopped(db, true, "someone");
  expect(await deliverAlerts(db, false, new Date(), io)).toMatchObject({ state: "sent" });
  const mail = calls.made.filter((c) => c.tool === "gmail.user.send.create1");
  expect(mail).toHaveLength(1);
  const raw = Buffer.from((mail[0]!.input as { body: { raw: string } }).body.raw, "base64url").toString("utf8");
  expect(raw).toMatch(/^To: asha@shop\.example *\r\n/);
  expect(raw).toContain("Swytchcode policy block-refund-over-limit (exit code 6)");
  expect(mail[0]!.tenant).toBe(FIRST_SHOP);
});

it("an alert email that is itself stopped raises no further alert, and the first one waits", async () => {
  calls.answer = (r) => blocked(r.tool === "gmail.user.send.create1" ? "email-known-clients-only" : "block-refund-over-limit");
  await io.razorpay.refund("pay_x", { amountPaise: 90_000_00, reason: "x" });
  expect(await deliverAlerts(db, false, new Date(), io)).toMatchObject({ state: "failed" });
  expect(await db.select().from(alerts)).toMatchObject([{ rule: "block-refund-over-limit", emailedAt: null }]);
});

it("the owner's own address is allowed by the email policy, a stranger's is not", async () => {
  const { guardrailConfig } = await import("@/lib/guardrails/config");
  const { buildPolicies, evaluatePolicies } = await import("@/lib/guardrails/policies");
  const { gmailSendBody } = await import("@/lib/integrations/gmail/parse");
  const policies = buildPolicies(await guardrailConfig(db));
  const to = (email: string) => evaluatePolicies(policies, "gmail.user.send.create1", { tenant: FIRST_SHOP, params: { userId: "me" }, body: gmailSendBody({ to: email, subject: "x", text: "x" }) }).decision;
  expect(to("asha@shop.example")).toBe("allowed");
  expect(to("thief@evil.example")).toBe("blocked");
});
