import { getEnv } from "../../env";
import { approvalProblem, EXACT_APPROVAL_ID } from "../../guardrails/bind";
import { blockedText } from "../live-call";
import { istDateKey } from "../../format";
import { preview } from "../slack/parse";
import { LEDGER_TITLE } from "../notion/parse";
import { failure, success } from "../result";
import type { GmailAdapter, LedgerRow, NotionAdapter, PaypalAdapter, RazorpayAdapter, SlackAdapter, TelegramAdapter, WhatsappAdapter } from "../types";
import { gmailSendBody } from "../gmail/parse";
import { invoiceCreateBody, refundBody } from "../paypal/body";
import { linkCreateBody, linkRefundBody } from "../razorpay/parse";
import { sendBody as telegramBody } from "../telegram/parse";
import { messageBody } from "../twilio/parse";
import { currentShop } from "../../tenant";
import { mockCall, mockWorld, nextId } from "./world";

function currency() {
  const env = getEnv();
  return { currency: env.PAYPAL_CURRENCY, inrPerUsd: env.DEMO_INR_PER_USD };
}

/** Mock twins of the live adapters. Same interfaces, same events, fixture data. */

const DAY_MS = 86_400_000;

/** Razorpay twin: same bodies, same policies, links kept in memory. */
export function createRazorpayMock(): RazorpayAdapter {
  const missing = (id: string) => failure<never>({ kind: "not_found", message: `Razorpay: ${id} not found`, httpStatus: 404 });
  return {
    createLink: async (input, ctx) => {
      const wrong = await approvalProblem(input.approvalStamp, { referenceId: input.referenceId, clientId: input.clientId, amountInr: input.amountPaise / 100 });
      if (wrong) return failure(await blockedText("razorpayCreateLink", wrong, ctx, EXACT_APPROVAL_ID));
      return mockCall("razorpayCreateLink", ctx, `${input.clientName}, Rs ${input.amountPaise / 100}`, () => {
        const id = nextId("plink_mock_");
        const link = { id, referenceId: input.referenceId, status: "created", amountPaise: input.amountPaise, paidPaise: 0, currency: input.currency, url: `https://rzp.io/i/${id}`, paymentIds: [] };
        mockWorld().links.set(id, link);
        return success({ ...link });
      }, { body: linkCreateBody(input) });
    },
    findLink: (referenceId, ctx) => mockCall("razorpayFindLink", ctx, referenceId, () => success([...mockWorld().links.values()].find((l) => l.referenceId === referenceId) ?? null)),
    getLink: (id, ctx) =>
      mockCall("razorpayGetLink", ctx, id, () => {
        const link = mockWorld().links.get(id);
        return link ? success({ ...link }) : missing(id);
      }),
    cancelLink: (id, ctx) =>
      mockCall("razorpayCancelLink", ctx, id, () => {
        const link = mockWorld().links.get(id);
        if (!link) return missing(id);
        link.status = "cancelled";
        return success({ id });
      }),
    refund: (paymentId, input, ctx) =>
      mockCall("razorpayRefund", ctx, `${paymentId}, Rs ${input.amountPaise / 100}`, () => success({ id: nextId("rfnd_mock_"), status: "processed", amount: input.amountPaise / 100, currency: "INR" }), { params: { payment_id: paymentId }, body: linkRefundBody(input) }),
  };
}

export function createPaypalMock(): PaypalAdapter {
  return {
    createInvoice: async (input, ctx) => {
      const wrong = await approvalProblem(input.approvalMemo, { referenceId: input.intentKey ?? "", amountInr: input.amountInr });
      if (wrong) return failure(await blockedText("paypalCreateInvoice", wrong, ctx, EXACT_APPROVAL_ID));
      return mockCall("paypalCreateInvoice", ctx, input.clientName, () => {
        const id = nextId("INV2-MOCK-");
        const inv = {
          id,
          number: id,
          status: "DRAFT",
          currency: "INR",
          amount: input.amountInr,
          amountInr: input.amountInr,
          recipientEmail: input.recipientEmail,
          recipientName: input.clientName,
          payUrl: `https://www.sandbox.paypal.com/invoice/p/#${id}`,
          dueDate: input.dueDate ?? istDateKey(new Date(Date.now() + 15 * DAY_MS)),
          reference: input.intentKey ?? null,
          paidAmount: null,
        };
        mockWorld().invoices.set(id, inv);
        return success(inv);
      }, { body: invoiceCreateBody(input, { cfg: currency(), businessName: currentShop().name, merchantEmail: getEnv().PAYPAL_MERCHANT_EMAIL }) });
    },
    sendInvoice: (invoiceId, _opts, ctx) =>
      mockCall("paypalSendInvoice", ctx, invoiceId, () => {
        const inv = mockWorld().invoices.get(invoiceId);
        if (!inv) return failure({ kind: "provider", message: `PayPal: invoice ${invoiceId} not found`, httpStatus: 404 });
        if (inv.status !== "DRAFT") return success({ invoiceId, payUrl: inv.payUrl });
        inv.status = "SENT";
        return success({ invoiceId, payUrl: inv.payUrl });
      }),
    getInvoice: (invoiceId, ctx) =>
      mockCall("paypalGetInvoice", ctx, invoiceId, () => {
        const inv = mockWorld().invoices.get(invoiceId);
        return inv ? success({ ...inv }) : failure({ kind: "provider", message: `PayPal: invoice ${invoiceId} not found`, httpStatus: 404 });
      }),
    listInvoices: (opts = {}, ctx) =>
      mockCall("paypalListInvoices", ctx, `page ${opts.page ?? 1}`, () => {
        const all = [...mockWorld().invoices.values()].reverse();
        const size = opts.pageSize ?? 20;
        const page = opts.page ?? 1;
        return success({ invoices: all.slice((page - 1) * size, page * size).map((i) => ({ ...i })), total: all.length });
      }),
    recordPayment: (invoiceId, input, ctx) =>
      mockCall("paypalRecordPayment", ctx, invoiceId, () => {
        const inv = mockWorld().invoices.get(invoiceId);
        if (!inv) return failure({ kind: "provider", message: `PayPal: invoice ${invoiceId} not found`, httpStatus: 404 });
        if (inv.status === "DRAFT") return failure({ kind: "provider", message: "PayPal: cannot record a payment on a draft invoice", httpStatus: 422 });
        inv.paidAmount = (inv.paidAmount ?? 0) + input.amountInr;
        inv.status = inv.paidAmount >= inv.amountInr ? "MARKED_AS_PAID" : "PARTIALLY_PAID";
        return success({ paymentId: nextId("MOCKPAY-") });
      }),
    refundCapture: (captureId, opts = {}, ctx) =>
      mockCall(
        "paypalRefundCapture",
        ctx,
        captureId,
        () => {
          // Only reached when the policies allow it (a small, explicit amount).
          const inv = mockWorld().invoices.get(captureId);
          if (!inv) return failure({ kind: "not_found", message: `PayPal: capture ${captureId} not found`, httpStatus: 404 });
          return success({ id: nextId("MOCKREFUND-"), status: "COMPLETED", amount: opts.amountInr ?? null, currency: "INR" });
        },
        { params: { capture_id: captureId }, body: refundBody(opts, currency()) },
      ),
    cancelInvoice: (invoiceId, _opts, ctx) =>
      mockCall(mockWorld().invoices.get(invoiceId)?.status === "DRAFT" ? "paypalDeleteDraft" : "paypalCancelInvoice", ctx, invoiceId, () => {
        const w = mockWorld();
        const inv = w.invoices.get(invoiceId);
        if (!inv) return failure({ kind: "provider", message: `PayPal: invoice ${invoiceId} not found`, httpStatus: 404 });
        if (inv.status === "DRAFT") w.invoices.delete(invoiceId);
        else inv.status = "CANCELLED";
        return success({ invoiceId });
      }),
  };
}

export function createGmailMock(): GmailAdapter {
  return {
    listUnread: (opts = {}, ctx) =>
      mockCall("gmailListMessages", ctx, "unread inbox", () =>
        success(
          [...mockWorld().inbox.values()]
            .filter((m) => m.labelIds.includes("UNREAD") && !m.labelIds.includes("Label_BahiProcessed"))
            .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
            .slice(0, opts.max ?? 10)
            .map((m) => ({ id: m.id, threadId: m.threadId })),
        ),
      ),
    getMessage: (id, ctx) =>
      mockCall("gmailGetMessage", ctx, id, () => {
        const m = mockWorld().inbox.get(id);
        return m ? success({ ...m, labelIds: [...m.labelIds] }) : failure({ kind: "provider", message: `Gmail: message ${id} not found`, httpStatus: 404 });
      }),
    sendEmail: (input, ctx) =>
      mockCall("gmailSend", ctx, `${input.to}: ${input.subject}`, () => {
        const id = nextId("mock-sent-");
        const threadId = input.threadId ?? `thread-${id}`;
        mockWorld().sent.push({ id, threadId, to: input.to, subject: input.subject, text: input.text });
        return success({ id, threadId });
      }, { params: { userId: "me" }, body: gmailSendBody(input) }),
    markProcessed: (id, ctx) =>
      mockCall("gmailModify", ctx, id, () => {
        const m = mockWorld().inbox.get(id);
        if (!m) return failure({ kind: "provider", message: `Gmail: message ${id} not found`, httpStatus: 404 });
        m.labelIds = [...m.labelIds.filter((l) => l !== "UNREAD"), "Label_BahiProcessed"];
        return success({ id });
      }),
    insertMessage: (input, ctx) =>
      mockCall("gmailInsert", ctx, `${input.from}: ${input.subject}`, () => {
        const id = nextId("mock-msg-");
        mockWorld().inbox.set(id, {
          id,
          threadId: `thread-${id}`,
          from: input.from,
          fromEmail: (/<([^>]+)>/.exec(input.from)?.[1] ?? input.from).toLowerCase(),
          to: input.to,
          subject: input.subject,
          receivedAt: input.date ?? new Date().toISOString(),
          snippet: input.text.slice(0, 120),
          bodyText: input.text,
          labelIds: ["INBOX", "UNREAD"],
          messageIdHeader: `<${id}@mock.bahi>`,
        });
        return success({ id });
      }),
  };
}

export function createSlackMock(): SlackAdapter {
  const channelId = (name: string) => `CMOCK${name.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 8)}`;
  const post = (name: string, text: string, ctx: Parameters<SlackAdapter["postOps"]>[1], kind: "update" | "alert" | "approval" = "update") =>
    mockCall("slackPost", ctx, `#${name}${kind === "update" ? "" : ` (${kind})`}: ${preview(text)}`, () => {
      const p = { channelId: channelId(name), channelName: name, ts: `${Math.floor(Date.now() / 1000)}.${String(nextId("")).padStart(6, "0")}` };
      mockWorld().slack.push({ ...p, text });
      return success(p);
    });
  return {
    resolveChannel: (name, ctx) => mockCall("slackListChannels", ctx, `#${name}`, () => success({ id: channelId(name.replace(/^#/, "")), name: name.replace(/^#/, "") })),
    postOps: (text, ctx) => post(currentShop().slackOps, text, ctx),
    postAlert: (text, ctx) => post(currentShop().slackAlerts, text, ctx, "alert"),
    postApproval: (text, ctx) => post(currentShop().slackApprovals, text, ctx, "approval"),
  };
}

export function createWhatsappMock(): WhatsappAdapter {
  return {
    send: (input, ctx) =>
      mockCall("whatsappSend", ctx, input.to, () => {
        const id = nextId("SMmock");
        mockWorld().whatsapp.push({ id, to: input.to, text: input.text ?? `[template] ${Object.values(input.template?.variables ?? {}).join(", ")}` });
        return success({ id });
      }, { body: messageBody(input, "+14155238886") }),
  };
}

export function createTelegramMock(): TelegramAdapter {
  return {
    send: (input, ctx) =>
      mockCall("telegramSend", ctx, input.chatId, () => {
        const id = `${input.chatId}:${nextId("")}`;
        mockWorld().telegram.push({ id, to: input.chatId, text: input.text, button: input.button });
        return success({ id });
      }, { body: telegramBody(input) }),
    bot: (ctx) => mockCall("telegramGetBot", ctx, "", () => success({ username: "bahi_sample_bot" })),
  };
}

export function createNotionMock(): NotionAdapter {
  const find = (pred: (r: LedgerRow) => boolean) => [...mockWorld().ledger.values()].find(pred) ?? null;
  const update = (pageId: string, patch: Partial<LedgerRow>) => {
    const row = mockWorld().ledger.get(pageId);
    if (!row) return failure<LedgerRow>({ kind: "provider", message: `Notion: page ${pageId} not found`, httpStatus: 404 });
    Object.assign(row, patch);
    return success({ ...row });
  };
  return {
    ensureLedgerDatabase: (ctx) =>
      mockCall("notionGetDataSource", ctx, LEDGER_TITLE, () =>
        success({ databaseId: "mock-db-ledger", dataSourceId: "mock-ds-ledger", title: LEDGER_TITLE, addedProperties: [], created: false }),
      ),
    listLedger: (opts = {}, ctx) =>
      mockCall("notionQuery", ctx, opts.status ? `${LEDGER_TITLE}: ${opts.status}` : LEDGER_TITLE, () =>
        success(
          [...mockWorld().ledger.values()]
            .filter((r) => !opts.status || r.status === opts.status)
            .slice(0, opts.limit ?? 100)
            .map((r) => ({ ...r })),
        ),
      ),
    findByIntentKey: (intentKey, ctx) => mockCall("notionQuery", ctx, `intent ${intentKey}`, () => success(find((r) => r.intentKey === intentKey))),
    upsertLedgerRow: (row, ctx) =>
      mockCall<LedgerRow & { created: boolean }>("notionCreatePage", ctx, row.client, () => {
        const existing = row.intentKey ? find((r) => r.intentKey === row.intentKey) : row.invoiceId ? find((r) => r.invoiceId === row.invoiceId) : null;
        if (existing) {
          Object.assign(existing, row, { updatedAt: new Date().toISOString() });
          return success({ ...existing, created: false });
        }
        const pageId = nextId("mock-page-");
        const created: LedgerRow = { ...row, pageId, url: null, updatedAt: new Date().toISOString() };
        mockWorld().ledger.set(pageId, created);
        return success({ ...created, created: true });
      }),
    markPaid: (pageId, ctx, paidOn = istDateKey(new Date())) => mockCall("notionUpdatePage", ctx, "Paid", () => update(pageId, { status: "Paid", paidOn })),
    setLastReminder: (pageId, date, ctx) => mockCall("notionUpdatePage", ctx, `reminder ${date}`, () => update(pageId, { lastReminder: date })),
    archiveRow: (pageId, ctx) =>
      mockCall("notionUpdatePage", ctx, "archive", () =>
        mockWorld().ledger.delete(pageId) ? success({ pageId }) : failure<{ pageId: string }>({ kind: "not_found", message: `Notion: page ${pageId} not found`, httpStatus: 404 }),
      ),
  };
}
