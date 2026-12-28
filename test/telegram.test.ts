import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";
import { receiveTelegram } from "@/lib/collect/telegram";
import { runWhatsappIn } from "@/lib/collect/whatsapp";
import { getDb, type Db } from "@/lib/db/client";
import { customers, invoices, messages } from "@/lib/db/schema";
import { reseedFixtures } from "@/lib/db/seed";
import { createIntegrations } from "@/lib/integrations";
import { mockWorld, resetMockWorld } from "@/lib/integrations/mock/world";
import { parseTelegram, validWebhookSecret, webhookSecret } from "@/lib/integrations/telegram/parse";
import { relay } from "@/lib/integrations/telegram/relay";
import { chatOf, createChatLink, listChats, redeemChatLink } from "@/lib/store/chats";
import { applyPayment } from "@/lib/store/invoices";
import { asTenant, FIRST_SHOP, setShopForProcess } from "@/lib/tenant";

vi.setConfig({ testTimeout: 60_000 });
// No model in tests: the reply is read as a promise, the date still comes from the real code.
vi.mock("@/lib/collect/classify", async (real) => {
  const m = await real<typeof import("@/lib/collect/classify")>();
  return { ...m, classifyReply: (text: string, o: { sentAt: Date }) => m.classifyReply(text, { ...o, classifier: { name: "test", classify: async () => ({ label: "promise", confidence: 0.95 }) } }) };
});

/** Friday 25 Sep 2026, 11:30 IST. */
const NOW = new Date("2026-09-25T06:00:00Z");
const TOKEN = `123456789:${"A".repeat(35)}`;
const io = createIntegrations("mock");
let db: Db;
let n = 0;

const wrote = (chat: number, text: string, extra: object = {}) => parseTelegram({ update_id: ++n, message: { message_id: ++n, from: { is_bot: false, first_name: "Ramesh" }, chat: { id: chat, type: "private" }, text, ...extra } })!;
const join = async (chat: number, customerId: string | null) => receiveTelegram(db, io, wrote(chat, `/start ${await createChatLink(db, customerId)}`));
const got = (chat: number) => mockWorld().telegram.filter((m) => m.to === String(chat));

beforeEach(async () => {
  resetMockWorld(NOW);
  db = await getDb();
  await reseedFixtures(db, NOW);
  await setShopForProcess(FIRST_SHOP, db);
}, 60_000);

it("the relay puts the token in the address, for four methods, and never gives it back", async () => {
  const calls: { url: string; body: unknown }[] = [];
  const telegram = (async (url: string, init: RequestInit) => (calls.push({ url, body: init.body }), new Response(`{"ok":false,"description":"bad /bot${TOKEN}/"}`, { status: 400 }))) as unknown as typeof fetch;
  const auth = `Bearer ${TOKEN}`;
  const r = await relay({ method: "POST", url: "/sendMessage", authorization: auth, body: '{"chat_id":"5","text":"hi"}' }, telegram);
  expect(calls[0]).toEqual({ url: `https://api.telegram.org/bot${TOKEN}/sendMessage`, body: '{"chat_id":"5","text":"hi"}' });
  expect(r.status).toBe(400);
  expect(r.body).not.toContain(TOKEN);
  await relay({ method: "POST", url: "/setWebhook", authorization: auth, body: '{"url":"https://a.example"}' }, telegram);
  expect(JSON.parse(calls[1]!.body as string)).toEqual({ url: "https://a.example", secret_token: webhookSecret(TOKEN) });
  for (const url of ["/deleteWebhook", "/../sendMessage/x", "/getUpdates"]) expect((await relay({ method: "GET", url, authorization: auth, body: "" }, telegram)).status).toBe(404);
  expect((await relay({ method: "GET", url: "/getMe", authorization: "Bearer x/../..", body: "" }, telegram)).status).toBe(401);
  expect(calls).toHaveLength(2);
  const down = await relay({ method: "GET", url: "/getMe", authorization: auth, body: "" }, (async () => Promise.reject(new Error(`no route to /bot${TOKEN}/getMe`))) as unknown as typeof fetch);
  expect(down).toMatchObject({ status: 502 });
  expect(down.body).not.toContain(TOKEN);
  expect([validWebhookSecret(webhookSecret(TOKEN), TOKEN), validWebhookSecret(null, TOKEN), validWebhookSecret("x", TOKEN)]).toEqual([true, false, false]);
});

it("a chat joins only through the owner's link, once, and strangers get nothing", async () => {
  expect(parseTelegram({ message: { message_id: 1, from: { is_bot: false, first_name: "x" }, chat: { id: -5, type: "group" }, text: "hi" } })).toBeNull();
  expect(await receiveTelegram(db, io, wrote(66, "/start"))).toBe("unknown");
  expect(await receiveTelegram(db, io, wrote(66, "Send Sharma a bill for 100"))).toBe("unknown");
  expect(await io.telegram.send({ chatId: "66", text: "hello" })).toMatchObject({ ok: false, error: { policyId: "telegram-known-chats-only" } });
  expect(await db.select().from(messages).where(eq(messages.channel, "telegram"))).toHaveLength(0);

  const code = (await createChatLink(db, "cl_verma"))!;
  expect(await asTenant("shop_other", () => redeemChatLink(db, code, { chatId: "77", name: "" }), db).catch(() => null)).toBeNull();
  expect(await redeemChatLink(db, code, { chatId: "55", name: "Verma" })).toMatchObject({ customerId: "cl_verma" });
  // Telegram may deliver the same Start twice; someone the link was forwarded to is refused.
  expect(await redeemChatLink(db, code, { chatId: "55", name: "Verma" })).not.toBeNull();
  expect(await redeemChatLink(db, code, { chatId: "66", name: "Thief" })).toBeNull();
  expect(await createChatLink(db, "cl_not_ours")).toBeNull();
  expect(await chatOf(db, "cl_verma")).toBe("55");
  // A new phone replaces the old one.
  await join(56, "cl_verma");
  expect((await listChats(db)).map((c) => c.chatId)).toEqual(["56"]);
});

it("the whole story on Telegram: bill, promise, payment, receipt, in the customer's language", async () => {
  await db.update(customers).set({ language: "english" }).where(eq(customers.id, "cl_verma"));
  await join(55, "cl_verma");
  expect(got(55)[0]!.text).toContain("will now come here");

  await db.insert(invoices).values({ id: "INV-TG", workspace: FIRST_SHOP, customerId: "cl_verma", description: "Mithai", amountPaise: 9_000_00, issuedOn: "2026-09-20", dueOn: "2026-09-24", referenceId: "ref-tg", intentKey: "k-tg", provider: "razorpay", providerId: "plink_tg", payUrl: "https://rzp.io/i/tg" });
  const { deliverInvoice } = await import("@/lib/billing/deliver-invoice");
  expect(await deliverInvoice(db, io, "INV-TG", NOW)).toEqual({ channel: "telegram", how: "Telegram" });
  expect(got(55)[1]).toMatchObject({ button: { text: "Pay now", url: "https://rzp.io/i/tg" } });
  expect(mockWorld().whatsapp).toHaveLength(0);

  // They answer the bill itself, so Bahi knows which one they mean.
  const ref = Number(got(55)[1]!.id.split(":")[1]!.replace(/\D/g, ""));
  const [sent] = await db.select().from(messages).where(eq(messages.id, "out:invoice:INV-TG"));
  await db.update(messages).set({ providerId: `55:${ref}` }).where(eq(messages.id, sent!.id));
  const promise = wrote(55, "I will pay on 28 September", { reply_to_message: { message_id: ref } });
  expect(await receiveTelegram(db, io, promise)).toBe("queued");
  expect(await receiveTelegram(db, io, promise)).toBe("duplicate");
  await db.update(messages).set({ at: NOW }).where(eq(messages.id, promise.id));
  await runWhatsappIn(db, io, promise.id, NOW);
  expect((await db.select().from(invoices).where(eq(invoices.id, "INV-TG")))[0]).toMatchObject({ pauseReason: "promise", promisedOn: "2026-09-28" });

  await applyPayment(db, { eventId: "ev_tg", type: "payment_link.paid", linkId: "plink_tg", referenceId: "ref-tg", linkPaidPaise: 9_000_00, currency: "INR", payment: { id: "pay_tg", amountPaise: 9_000_00, method: "upi", paidAt: new Date(NOW.getTime() + 60_000) }, payload: {} });
  const { sendReceipt } = await import("@/lib/collect/thank");
  await sendReceipt(db, io, { invoiceId: "INV-TG", paymentId: "pay_tg", amountPaise: 9_000_00 }, NOW);
  const last = got(55).at(-1)!;
  expect(last.text).toContain("we have received ₹9,000 (INV-TG)");
  expect(last.button?.text).toBe("See the receipt");
});

it("the owner's chat gives orders and gets approvals, but a yes in the chat approves nothing", async () => {
  await join(99, null);
  const { askOwnerInChat } = await import("@/lib/guardrails/ask-owner");
  const { getApprovalStore } = await import("@/lib/guardrails/approvals");
  await db.insert(invoices).values({ id: "INV-BIG2", workspace: FIRST_SHOP, customerId: "cl_verma", description: "Mithai", amountPaise: 80_000_00, issuedOn: "2026-09-25", dueOn: "2026-10-02", referenceId: "ref-big2", intentKey: "k-big2", provider: "razorpay" });
  const a = await getApprovalStore().create({ runId: null, callId: "c", via: "bahi", policyId: "link-approval-over-threshold", tool: "razorpay.payment_link.create", client: "Verma Sweets", amountInr: 80_000, description: "Mithai", channel: "#approvals", explain: null, timeoutMs: 60_000, invoiceId: "INV-BIG2" });
  expect(await askOwnerInChat(db, io, a, "https://bahi.example")).toBeNull();
  const ask = got(99).at(-1)!;
  expect(ask.text).toContain("Approval needed: Verma Sweets, ₹80,000");
  expect(ask.text).not.toMatch(/seema|upar/);
  expect(ask.button?.url).toMatch(/^https:\/\/bahi\.example\/approve\/[\w-]{32}$/);

  const yes = wrote(99, "yes");
  await receiveTelegram(db, io, yes);
  await runWhatsappIn(db, io, yes.id, NOW);
  expect(got(99).at(-1)!.text).toContain("does not approve it");
  expect((await getApprovalStore().get(a.id))?.status).toBe("pending");

  const { getSettings } = await import("@/lib/store/settings");
  expect(await receiveTelegram(db, io, wrote(99, "/stop"))).toBe("done");
  expect((await getSettings(db)).stopped).toBe(true);
  await receiveTelegram(db, io, wrote(99, "start"));
  expect((await getSettings(db)).stopped).toBe(false);
});
