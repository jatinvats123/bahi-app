import { z } from "zod";
import inboxJson from "@fixtures/inbox.json";
import { getClients, getInvoices } from "../../fixtures";
import type { ExecError } from "../../swytch/errors";
import { ownerMessage } from "../../swytch/errors";
import { TOOLS, type ToolKey } from "../../swytch/tools";
import { INTEGRATION_LABEL } from "../../verbs";
import type { InvoiceStatus } from "../../ledger";
import type { CallInput, PastCall } from "../../guardrails/policies";
import { alertStoppedCall } from "../../guardrails/alerts";
import { stopProblem } from "../../guardrails/stop";
import { failure, type Outcome } from "../result";
import { isConnected } from "../../store/connections";
import { noteCall } from "../../store/provider-calls";
import { FIRST_SHOP, tenantId } from "../../tenant";
import { mockPolicies, mockPolicyCheck } from "./policy";
import { NOTION_STATUS_FROM_APP, type CallCtx, type EmailMessage, type LedgerRow, type PaymentLink, type PaypalInvoice, type SlackPost } from "../types";

/**
 * In-memory world behind the mock adapters (SWYTCH_MODE=mock). Seeded from
 * fixtures/, mutated by calls, reset with resetMockWorld(). Mock calls emit the
 * same RunEvents as live calls so the console behaves identically.
 * Never presented as real: the UI shows the "Mock data" badge in mock mode.
 */

const MIN = 60_000;

export const InboxFixtureSchema = z.object({
  emails: z.array(
    z.object({
      id: z.string(),
      clientId: z.string().nullable(),
      from: z.string().optional(),
      kind: z.enum(["invoice_request", "payment_confirmation", "refund_request", "complaint", "other", "suspicious"]),
      subject: z.string(),
      text: z.string(),
      receivedOffsetMinutes: z.number(),
    }),
  ),
});

const PAYPAL_STATUS: Record<InvoiceStatus, string> = {
  draft: "DRAFT",
  awaiting_approval: "DRAFT",
  sent: "SENT",
  part_paid: "PARTIALLY_PAID",
  overdue: "SENT",
  paid: "PAID",
  disputed: "SENT",
  cancelled: "CANCELLED",
};

export interface MockWorld {
  invoices: Map<string, PaypalInvoice>;
  ledger: Map<string, LedgerRow>;
  inbox: Map<string, EmailMessage>;
  sent: { id: string; threadId: string; to: string; subject: string; text: string }[];
  whatsapp: { id: string; to: string; text: string }[];
  telegram: { id: string; to: string; text: string; button?: { text: string; url: string } }[];
  slack: (SlackPost & { text: string })[];
  /** Razorpay links by plink id. */
  links: Map<string, PaymentLink>;
  /** Calls that passed the policies, for rules about earlier calls (repeat, sum, returned_by). */
  history: PastCall[];
  seq: number;
}

function empty(): MockWorld {
  return { invoices: new Map(), ledger: new Map(), inbox: new Map(), sent: [], whatsapp: [], telegram: [], slack: [], links: new Map(), history: [], seq: 100 };
}

function seed(now: Date): MockWorld {
  const clients = new Map(getClients().map((c) => [c.id, c]));
  const w = empty();
  for (const inv of getInvoices(now)) {
    const client = clients.get(inv.clientId);
    w.invoices.set(inv.id, {
      id: inv.id,
      number: inv.id,
      status: PAYPAL_STATUS[inv.status],
      currency: "INR",
      amount: inv.amountInr,
      amountInr: inv.amountInr,
      recipientEmail: client?.paypalEmail ?? inv.clientEmail,
      recipientName: inv.clientName,
      payUrl: `https://www.sandbox.paypal.com/invoice/p/#${inv.id}`,
      dueDate: inv.dueOn,
      reference: `mock-${inv.id}`,
      paidAmount: inv.status === "paid" ? inv.amountInr : null,
    });
    const paid = inv.status === "paid";
    const link: PaymentLink = {
      id: `plink_mock_${inv.id}`,
      referenceId: `mock-${inv.id}`,
      status: paid ? "paid" : "created",
      amountPaise: inv.amountInr * 100,
      paidPaise: paid ? inv.amountInr * 100 : 0,
      currency: "INR",
      url: `https://rzp.io/i/mock-${inv.id}`,
      paymentIds: paid ? [`pay_mock_${inv.id}`] : [],
    };
    w.links.set(link.id, link);
    // The live job fetches every paid link once; that is what lets the refund policy know the payment.
    if (paid) w.history.push({ tool: TOOLS.razorpayGetLink.id, input: {}, response: { payments: link.paymentIds.map((payment_id) => ({ payment_id })) }, at: now.getTime() });
    const pageId = `mock-page-${inv.id}`;
    w.ledger.set(pageId, {
      pageId,
      client: inv.clientName,
      clientEmail: inv.clientEmail,
      amountInr: inv.amountInr,
      description: inv.description,
      invoiceId: inv.id,
      invoiceUrl: `https://www.sandbox.paypal.com/invoice/p/#${inv.id}`,
      status: NOTION_STATUS_FROM_APP[inv.status],
      issued: inv.issuedOn,
      due: inv.dueOn,
      lastReminder: inv.lastReminderOn,
      paidOn: inv.paidOn,
      intentKey: `mock-${inv.id}`,
      url: null,
    });
  }
  for (const e of InboxFixtureSchema.parse(inboxJson).emails) {
    const client = e.clientId ? clients.get(e.clientId) : undefined;
    const from = e.from ?? (client ? `${client.contact} <${client.email}>` : "unknown@example.com");
    w.inbox.set(e.id, {
      id: e.id,
      threadId: `thread-${e.id}`,
      from,
      fromEmail: (/<([^>]+)>/.exec(from)?.[1] ?? from).toLowerCase(),
      to: "owner@dukaansetu.example",
      subject: e.subject,
      receivedAt: new Date(now.getTime() + e.receivedOffsetMinutes * MIN).toISOString(),
      snippet: e.text.slice(0, 120).replace(/\s+/g, " "),
      bodyText: e.text,
      labelIds: ["INBOX", "UNREAD"],
      messageIdHeader: `<${e.id}@mock.bahi>`,
    });
  }
  return w;
}

/** Each shop has its own accounts, so its own world. Only the sample shop starts with data. */
const worlds = new Map<string, MockWorld>();

export function mockWorld(): MockWorld {
  const id = tenantId();
  const w = worlds.get(id) ?? (id === FIRST_SHOP ? seed(new Date()) : empty());
  worlds.set(id, w);
  return w;
}

export function resetMockWorld(now: Date = new Date()): MockWorld {
  const w = seed(now);
  worlds.set(FIRST_SHOP, w);
  return w;
}

export function nextId(prefix: string): string {
  const w = mockWorld();
  w.seq += 1;
  // Ids stay unique across shops, as real provider ids are.
  return `${prefix}${tenantId() === FIRST_SHOP ? "" : `${tenantId().slice(-6)}_`}${w.seq}`;
}

/** Stable fake latency per tool so mock timelines look plausible and tests stay deterministic. */
function fakeMs(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 90 + (h % 320);
}

/**
 * Run a mock operation as if it were a Swytchcode call: emits tool_call and
 * tool_result (plus policy events for blocks) exactly like the live runtime.
 */
/**
 * One mock call, emitting the same events as a live Swytchcode call. When `policyInput` is
 * given (the exact request body the live adapter would send), the generated guard policies are
 * checked first, like the kernel's pre-execution check: a blocked call never runs `fn`.
 */
export async function mockCall<T>(key: ToolKey, ctx: CallCtx | undefined, summary: string, fn: () => Outcome<T>, policyInput?: CallInput): Promise<Outcome<T>> {
  const def = TOOLS[key];
  const callId = ctx?.callId ?? `m_${Math.random().toString(36).slice(2, 10)}`;
  const emit = ctx?.onEvent;
  const ms = fakeMs(def.id);
  emit?.({ type: "tool_call", callId, integration: def.integration, tool: def.id, inputSummary: summary });
  const policies = policyInput ? await mockPolicies() : [];
  const missing: ExecError | null = (await isConnected(def.integration)) ? null : { kind: "not_connected", category: "tenant_not_connected", message: `${INTEGRATION_LABEL[def.integration]} is not connected for this shop (mock)`, retryable: false };
  const blocked = (await stopProblem(def)) ?? missing ?? (policyInput ? mockPolicyCheck(policies, def.id, policyInput, mockWorld().history) : null);
  if (policyInput && !blocked) mockWorld().history.push({ tool: def.id, input: { ...policyInput, tenant: tenantId() }, at: Date.now() });
  let out: Outcome<T>;
  if (blocked) {
    out = failure(blocked, 0);
  } else {
    try {
      out = fn();
    } catch (e) {
      out = failure({ kind: "unknown", message: e instanceof Error ? e.message : String(e) }, ms);
    }
  }
  out = { ...out, ms: blocked ? 0 : ms };
  await noteCall(def.integration, out.ok ? null : out.error);
  if (!out.ok) {
    const err: ExecError = out.error;
    await alertStoppedCall(def.id, err, summary);
    if (err.kind === "policy_blocked") emit?.({ type: "policy", callId, decision: "blocked", policyId: err.policyId ?? "unknown", message: err.message, exitCode: err.exitCode ?? null });
    if (err.kind === "approval_required") {
      // Like the live runtime: the approval desk emits the approval events and the eventual result.
      emit?.({ type: "policy", callId, decision: "approval_required", policyId: err.policyId ?? "unknown", message: err.message });
      return out;
    }
  } else if (policyInput) {
    const ids = policies.filter((p) => p.target.includes(def.id)).map((p) => p.id);
    if (ids.length) emit?.({ type: "policy", callId, decision: "allowed", policyId: ids.join(","), message: "Swytchcode: policy ok (mock)" });
  }
  emit?.({ type: "tool_result", callId, ok: out.ok, summary: out.ok ? def.done : ownerMessage(out.error, INTEGRATION_LABEL[def.integration]), ms: out.ms, retries: 0, ...(!out.ok && out.error.kind === "not_connected" ? { connect: true } : {}) });
  return out;
}
