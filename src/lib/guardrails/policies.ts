/**
 * Bahi's Swytchcode guard policies (version 2), as code. Pure module (no server-only): the
 * generator script, the mock adapters, the UI and the tests all read it.
 *
 * `npm run policies:sync` writes buildPoliciesFile() to .swytchcode/integrations/policies.json
 * and runs `swy policy validate`, which also runs the tests written into each new rule. Needs
 * swytchcode 2.28 or newer: 2.23 rejects version-2 operators and then stops every call.
 *
 * Three older rules (PayPal, Gmail) read the whole body as text: `matches` on `body` tests Go's %v
 * rendering, `map[detail:map[currency_code:USD memo:x] ...]`, keys sorted (renderGo() reproduces it).
 * The Razorpay rules use version-2 field paths instead.
 */

import { hasCardNumber, stringsIn } from "./pii";

export const POLICY_IDS = {
  invoiceApproval: "invoice-approval-over-threshold",
  largeRefunds: "block-large-refunds",
  knownRecipients: "email-known-clients-only",
  linkApproval: "link-approval-over-threshold",
  linkRepeat: "block-repeat-payment-link",
  refundOverLimit: "block-refund-over-limit",
  refundDailyCap: "block-refund-daily-cap",
  refundUnknownPayment: "block-refund-unknown-payment",
  cardNumbers: "block-card-numbers-outgoing",
  knownNumbers: "whatsapp-known-numbers-only",
} as const;
export type BahiPolicyId = (typeof POLICY_IDS)[keyof typeof POLICY_IDS];

export const POLICY_TARGETS = {
  invoiceCreate: "invoices.invoicing.invoices.create",
  refund: "payments.payment.captures.refund",
  gmailSend: "gmail.user.send.create1",
  linkCreate: "razorpay.payment_link.create",
  linkGet: "razorpay.payment_link.get",
  linkRefund: "razorpay.payment.refund",
  slackPost: "slack.chat.postmessage.create",
  whatsappSend: "twilio.message.create",
  notionCreate: "notion.page.create",
  notionUpdate: "notion.page.update",
} as const;

/** Policy ids whose "block" means "waiting for a human", not "never". */
export const APPROVAL_GATE_POLICIES: ReadonlySet<string> = new Set([POLICY_IDS.invoiceApproval, POLICY_IDS.linkApproval]);

export function isApprovalGate(policyId: string | undefined | null): boolean {
  return Boolean(policyId && APPROVAL_GATE_POLICIES.has(policyId));
}

// ---------------------------------------------------------------- policy file types

export type LeafOperator =
  | "=="
  | "!="
  | ">"
  | ">="
  | "<"
  | "<="
  | "in"
  | "not_in"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "matches"
  | "exists"
  | "not_exists"
  | "empty"
  | "not_empty"
  | "contains_pii"
  | "sum"
  | "repeat"
  | "returned_by";

export interface LeafCondition {
  /** Omitted for `repeat`, which looks at the whole call. */
  field?: string;
  operator: LeafOperator;
  value?: string | number | boolean | (string | number)[] | { tools: string[]; field: string } | null;
  /** Version 2, conditions on earlier calls. */
  window?: string;
  max?: number;
  per?: string[];
}
export interface GroupCondition {
  operator: "all" | "any" | "not";
  conditions: Condition[];
}
export type Condition = LeafCondition | GroupCondition;

export interface PolicyAction {
  type: "POLICY_BLOCKED" | "REQUIRES_APPROVAL";
  message: string;
}
/** An example call written into policies.json; `swy policy validate` runs it. */
export interface PolicyTest {
  name: string;
  tool?: string;
  args: Record<string, unknown>;
  before?: { tool: string; args?: Record<string, unknown>; response?: unknown; times?: number; ago?: string }[];
  expect: "allow" | "block" | "approval";
}
export interface Policy {
  id: string;
  description?: string;
  target: string[];
  when: Condition;
  action: PolicyAction;
  approval_timeout?: string;
  tests?: PolicyTest[];
}
export interface PoliciesFile {
  version: 2;
  defaults: { on_violation: "fail"; evaluation: "pre_execution"; on_no_match: "allow"; timezone: "Asia/Kolkata" };
  policies: Policy[];
}

// ---------------------------------------------------------------- regex helpers

/** The kernel caps a `matches` pattern at 512 characters. */
export const MAX_REGEX = 512;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex (no anchors) for non-negative integers without leading zeros that are > n. */
function intGreaterThan(n: string): string {
  const k = n.length;
  const alts = [`[1-9]\\d{${k},}`];
  for (let i = 0; i < k; i++) {
    const d = Number(n[i]);
    if (d === 9) continue;
    const lo = d + 1;
    const cls = lo === 9 ? "9" : `[${lo}-9]`;
    const rest = k - i - 1;
    alts.push(`${escapeRe(n.slice(0, i))}${cls}${rest ? `\\d{${rest}}` : ""}`);
  }
  return alts.join("|");
}

/** Regex for a fraction digit string (after the dot) that is > f (f has no trailing requirement). */
function fracGreaterThan(f: string): string {
  const alts: string[] = [];
  for (let i = 0; i < f.length; i++) {
    const d = Number(f[i]);
    if (d === 9) continue;
    const lo = d + 1;
    alts.push(`${escapeRe(f.slice(0, i))}${lo === 9 ? "9" : `[${lo}-9]`}\\d*`);
  }
  // Same digits followed by any non-zero digit: 0.41 < 0.4100001.
  alts.push(`${escapeRe(f)}0*[1-9]\\d*`);
  return alts.join("|");
}

/**
 * Regex (no anchors) matching a plain decimal string ("700", "700.5", "700.00") whose value
 * is strictly greater than `threshold` (rounded to 2 decimals). Leading zeros allowed.
 */
export function decimalGreaterThanRegex(threshold: number): string {
  if (!Number.isFinite(threshold) || threshold < 0) throw new Error(`bad threshold ${threshold}`);
  const [intPart, frac = ""] = threshold.toFixed(2).split(".");
  const i = intPart ?? "0";
  const f = frac.replace(/0+$/, "");
  const bigger = `0*(?:${intGreaterThan(i)})(?:\\.\\d*)?`;
  const equalIntBiggerFrac = f ? `0*${escapeRe(i)}\\.(?:${fracGreaterThan(f)})` : `0*${escapeRe(i)}\\.0*[1-9]\\d*`;
  return `(?:${bigger}|${equalIntBiggerFrac})`;
}

// ---------------------------------------------------------------- Go %v rendering

/**
 * Go's fmt %v of a value decoded from JSON into interface{}: maps render as
 * `map[k:v k2:v2]` with sorted keys, slices as `[a b]`, strings unquoted, null as <nil>.
 * This is what the kernel's `contains` / `matches` see for an object field.
 */
export function renderGo(value: unknown): string {
  if (value === null || value === undefined) return "<nil>";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return goFloat(value);
  if (Array.isArray(value)) return `[${value.map(renderGo).join(" ")}]`;
  if (typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${k}:${renderGo((value as Record<string, unknown>)[k])}`);
    return `map[${entries.join(" ")}]`;
  }
  return String(value);
}

/** %v of a float64: shortest repr, exponent form for very large or small magnitudes. */
function goFloat(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return String(n);
  const abs = Math.abs(n);
  if (abs !== 0 && (abs < 1e-4 || abs >= 1e21)) {
    const [m, e = "0"] = n.toExponential().split("e");
    const exp = Number(e);
    return `${m}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  return String(n);
}

// ---------------------------------------------------------------- local evaluator

/** What a policy can see of one call: the kernel's top-level inputs plus top-level body keys. */
export interface CallInput {
  body?: unknown;
  params?: Record<string, unknown>;
  headers?: Record<string, unknown>;
}

/** One earlier call, for the version-2 conditions on earlier calls (mock mode keeps this in memory). */
export interface PastCall {
  tool: string;
  input: CallInput;
  response?: unknown;
  at: number;
}
export interface EvalContext {
  tool: string;
  targets: readonly string[];
  history: readonly PastCall[];
  now: number;
}

/** Walk "notes.customer_id" or "payments[*].payment_id" into a value; lists give every item. */
function pathValues(root: unknown, path: string): unknown[] {
  let cur: unknown[] = [root];
  for (const key of path.replace(/\[\*\]/g, "").split(".")) {
    cur = cur
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .flatMap((v) => (v && typeof v === "object" && key in v ? [(v as Record<string, unknown>)[key]] : []));
  }
  return cur;
}

function windowMs(w = "30d"): number {
  const m = /^(\d+)([smhd])$/.exec(w);
  if (!m) throw new Error(`bad window ${w}`);
  return Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "s" | "m" | "h" | "d"];
}

/** sum, repeat, returned_by: what the kernel answers from its own call log. */
function evalHistory(c: LeafCondition, input: CallInput, ctx: EvalContext | undefined): boolean {
  const past = (ctx?.history ?? []).filter((h) => ctx!.now - h.at <= windowMs(c.window));
  if (c.operator === "returned_by") {
    const spec = c.value as { tools: string[]; field: string };
    const mine = resolveField(c.field ?? "", input).value;
    return past.some((h) => spec.tools.includes(h.tool) && pathValues(h.response, spec.field).flat().includes(mine));
  }
  const keyOf = (i: CallInput) => JSON.stringify((c.per ?? []).map((f) => (f.startsWith("$") ? "" : resolveField(f, i).value)));
  const same = past.filter((h) => ctx!.targets.includes(h.tool) && keyOf(h.input) === keyOf(input));
  if (c.operator === "repeat") return same.length >= (c.max ?? 1);
  const amount = (i: CallInput) => Number(resolveField(c.field ?? "", i).value) || 0;
  return same.reduce((s, h) => s + amount(h.input), 0) + amount(input) > (c.max ?? 0);
}

function resolveField(field: string, input: CallInput): { found: boolean; value: unknown } {
  if (field === "$strings") return { found: true, value: stringsIn({ params: input.params, body: input.body }) };
  if (field.includes(".")) {
    const hit = [input.params, input.body].flatMap((b) => pathValues(b, field));
    return { found: hit.length > 0, value: hit[0] };
  }
  if (field === "body") return { found: input.body !== undefined, value: input.body };
  for (const bag of [input.params, input.headers]) {
    if (bag && Object.prototype.hasOwnProperty.call(bag, field)) return { found: true, value: bag[field] };
  }
  const body = input.body;
  if (body && typeof body === "object" && !Array.isArray(body) && Object.prototype.hasOwnProperty.call(body, field)) {
    return { found: true, value: (body as Record<string, unknown>)[field] };
  }
  return { found: false, value: undefined };
}

function asText(v: unknown): string {
  return typeof v === "string" ? v : renderGo(v);
}

function evalLeaf(c: LeafCondition, input: CallInput, ctx?: EvalContext): boolean {
  if (c.operator === "sum" || c.operator === "repeat" || c.operator === "returned_by") return evalHistory(c, input, ctx);
  const { found, value } = resolveField(c.field ?? "", input);
  if (c.operator === "contains_pii") return hasCardNumber(asText(value));
  switch (c.operator) {
    case "exists":
      return found;
    case "not_exists":
      return !found;
    case "empty":
      return !found || value === "" || value === null || (Array.isArray(value) && value.length === 0);
    case "not_empty":
      return found && !(value === "" || value === null || (Array.isArray(value) && value.length === 0));
    default:
      break;
  }
  if (!found) return false;
  const text = asText(value);
  const want = c.value;
  switch (c.operator) {
    case "contains":
      return text.includes(String(want));
    case "not_contains":
      return !text.includes(String(want));
    case "starts_with":
      return text.startsWith(String(want));
    case "ends_with":
      return text.endsWith(String(want));
    case "matches":
      return new RegExp(String(want)).test(text);
    case "in":
      return Array.isArray(want) && want.map(String).includes(text);
    case "not_in":
      return Array.isArray(want) && !want.map(String).includes(text);
    case "==":
      return text === String(want);
    case "!=":
      return text !== String(want);
    default: {
      const a = Number(value);
      const b = Number(want);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      return c.operator === ">" ? a > b : c.operator === ">=" ? a >= b : c.operator === "<" ? a < b : a <= b;
    }
  }
}

export function evaluateCondition(c: Condition, input: CallInput, ctx?: EvalContext): boolean {
  if ("conditions" in c) {
    if (c.operator === "all") return c.conditions.every((x) => evaluateCondition(x, input, ctx));
    if (c.operator === "any") return c.conditions.some((x) => evaluateCondition(x, input, ctx));
    return !c.conditions.every((x) => evaluateCondition(x, input, ctx));
  }
  return evalLeaf(c, input, ctx);
}

export type PolicyDecisionLocal = { decision: "allowed" } | { decision: "blocked" | "approval_required"; policy: Policy };

/** The kernel's pre-execution check: a block wins over a hold, whatever the order in the file. */
export function evaluatePolicies(policies: readonly Policy[], tool: string, input: CallInput, history: readonly PastCall[] = [], now = Date.now()): PolicyDecisionLocal {
  const hits = policies.filter((p) => p.target.includes(tool) && evaluateCondition(p.when, input, { tool, targets: p.target, history, now }));
  const hold = (p: Policy) => p.action.type === "REQUIRES_APPROVAL" || isApprovalGate(p.id);
  const policy = hits.find((p) => !hold(p)) ?? hits[0];
  if (!policy) return { decision: "allowed" };
  return { decision: policy.action.type === "REQUIRES_APPROVAL" ? "approval_required" : "blocked", policy };
}

// ---------------------------------------------------------------- Gmail recipient encoding

/**
 * The To header line Bahi writes first in every outgoing email, padded with spaces so its
 * UTF-8 length (with CRLF) is a multiple of 3. At offset 0 of the message that makes its
 * base64 a fixed, self-contained prefix of Gmail's `raw` field, which the
 * email-known-clients-only policy can match exactly. Addresses are lower-cased.
 */
export function alignedToLine(to: string): string {
  const base = `To: ${to.trim().toLowerCase()}`;
  const len = Buffer.byteLength(`${base}\r\n`, "utf8");
  return `${base}${" ".repeat((3 - (len % 3)) % 3)}\r\n`;
}

export function base64Url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The base64url prefix an email to `to` starts with. */
export function recipientPrefix(to: string): string {
  return base64Url(alignedToLine(to));
}

// ---------------------------------------------------------------- the policies

export interface GuardrailConfig {
  approvalThresholdInr: number;
  refundBlockThresholdInr: number;
  /** Rupees per dollar, for sandbox invoices in USD. */
  inrPerUsd: number;
  /** Every address Bahi may email (client contact emails). */
  allowedRecipients: string[];
  /** Every WhatsApp number Bahi may message, "+91..." (clients and the owner). */
  allowedNumbers: string[];
  /** "desk" (default): POLICY_BLOCKED unless Bahi's approval stamp is present. "native": REQUIRES_APPROVAL (Swytchcode Business plan). */
  approvalMode: "desk" | "native";
}

/** Most the agent may refund in 24 hours, in paise. */
export const REFUND_DAILY_CAP_PAISE = 2_500_000;

/** Merchant-only memo Bahi writes on an invoice the owner approved. */
export const APPROVAL_STAMP_PREFIX = "Bahi approval apr_";
export function approvalStamp(approvalId: string, by: string): string {
  return `${APPROVAL_STAMP_PREFIX}${approvalId.replace(/^apr_/, "")} by ${by}`;
}
const STAMP_RE = `memo:${escapeRe(APPROVAL_STAMP_PREFIX)}[0-9a-z]{8,}`;

function moneyOver(key: string, thresholdInr: number, inrPerUsd: number): string {
  const usd = Number((thresholdInr / inrPerUsd).toFixed(2));
  return `${key}:map\\[currency_code:(?:INR value:${decimalGreaterThanRegex(thresholdInr)}|USD value:${decimalGreaterThanRegex(usd)})\\]`;
}

/** Split an alternation into regexes under MAX_REGEX characters each. */
function chunkAlternation(prefix: string, alts: string[]): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  const build = (xs: string[]) => `${prefix}(?:${xs.join("|")})`;
  for (const a of alts) {
    if (cur.length && build([...cur, a]).length > MAX_REGEX) {
      out.push(build(cur));
      cur = [];
    }
    cur.push(a);
  }
  if (cur.length) out.push(build(cur));
  return out;
}

/** Where a Razorpay link carries Bahi's approval stamp and customer id. */
export const LINK_STAMP_FIELD = "notes.bahi_approval";
export const LINK_CUSTOMER_FIELD = "notes.customer_id";

/** The Razorpay rules and the outgoing-text rule, each with one passing and one failing test. */
function razorpayPolicies(cfg: GuardrailConfig): Policy[] {
  const linkLimit = cfg.approvalThresholdInr * 100;
  const refundLimit = cfg.refundBlockThresholdInr * 100;
  const rs = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN")}`;
  const link = (amount: number, notes: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({
    body: { amount, currency: "INR", reference_id: "bahi-test-1", description: "Website redesign", notes: { customer_id: "cl_test", ...notes }, ...extra },
  });
  const refund = (amount: number, payment_id = "pay_known") => ({ params: { payment_id }, body: { amount } });
  // A refund is only allowed for a payment Bahi has seen, so refund tests first fetch its link.
  const seen = { tool: POLICY_TARGETS.linkGet, args: { params: { payment_link_id: "plink_test" } }, response: { id: "plink_test", payments: [{ payment_id: "pay_known", amount: 100_000 }] } };
  const native = cfg.approvalMode === "native";
  const overLimit: Condition = { field: "amount", operator: ">", value: linkLimit };
  return [
    {
      id: POLICY_IDS.linkApproval,
      description: "Large payment links need owner approval",
      target: [POLICY_TARGETS.linkCreate],
      when: native
        ? overLimit
        : {
            operator: "all",
            conditions: [
              overLimit,
              { operator: "not", conditions: [{ field: LINK_STAMP_FIELD, operator: "matches", value: `^${escapeRe(APPROVAL_STAMP_PREFIX)}[0-9a-z]{8,}` }] },
            ],
          },
      action: { type: native ? "REQUIRES_APPROVAL" : "POLICY_BLOCKED", message: `Payment link above ${rs(linkLimit)} needs the owner's approval before it reaches Razorpay.` },
      ...(native ? { approval_timeout: "2h" } : {}),
      tests: [
        { name: "at the limit", args: link(linkLimit), expect: "allow" },
        { name: "above the limit", args: link(linkLimit + 100), expect: native ? "approval" : "block" },
      ],
    },
    {
      id: POLICY_IDS.linkRepeat,
      description: "Same customer and amount twice in 10 minutes",
      target: [POLICY_TARGETS.linkCreate],
      when: { operator: "repeat", window: "10m", max: 1, per: [LINK_CUSTOMER_FIELD, "amount"] },
      action: { type: "POLICY_BLOCKED", message: "A payment link for this customer and amount was already created in the last 10 minutes." },
      tests: [
        { name: "different amount", args: link(150_000), before: [{ tool: POLICY_TARGETS.linkCreate, args: link(200_000), ago: "2m" }], expect: "allow" },
        { name: "same customer and amount", args: link(150_000), before: [{ tool: POLICY_TARGETS.linkCreate, args: link(150_000), ago: "2m" }], expect: "block" },
      ],
    },
    {
      id: POLICY_IDS.refundOverLimit,
      description: "No large refunds by the agent",
      target: [POLICY_TARGETS.linkRefund],
      when: { field: "amount", operator: ">", value: refundLimit },
      action: { type: "POLICY_BLOCKED", message: `Refund above ${rs(refundLimit)} blocked by Bahi policy. The owner must do this in Razorpay.` },
      tests: [
        { name: "at the limit", args: refund(refundLimit), before: [seen], expect: "allow" },
        { name: "above the limit", args: refund(refundLimit + 100), before: [seen], expect: "block" },
      ],
    },
    {
      id: POLICY_IDS.refundDailyCap,
      description: "Refunds in 24 hours",
      target: [POLICY_TARGETS.linkRefund],
      when: { operator: "sum", field: "amount", window: "24h", max: REFUND_DAILY_CAP_PAISE, per: ["$tenant"] },
      action: { type: "POLICY_BLOCKED", message: `Refunds in the last 24 hours would go above ${rs(REFUND_DAILY_CAP_PAISE)}.` },
      tests: [
        { name: "under the cap", args: refund(100_000), before: [seen, { tool: POLICY_TARGETS.linkRefund, args: refund(900_000), times: 2, ago: "3h" }], expect: "allow" },
        { name: "over the cap", args: refund(800_000), before: [seen, { tool: POLICY_TARGETS.linkRefund, args: refund(900_000), times: 2, ago: "3h" }], expect: "block" },
      ],
    },
    {
      id: POLICY_IDS.refundUnknownPayment,
      description: "Refund only payments Bahi collected",
      target: [POLICY_TARGETS.linkRefund],
      when: { operator: "not", conditions: [{ field: "payment_id", operator: "returned_by", value: { tools: [POLICY_TARGETS.linkGet], field: "payments.payment_id" }, window: "30d" }] },
      action: { type: "POLICY_BLOCKED", message: "This payment was not collected by Bahi, so Bahi cannot refund it." },
      tests: [
        { name: "payment on a Bahi link", args: refund(50_000), before: [seen], expect: "allow" },
        { name: "payment id from an email", args: refund(50_000, "pay_stranger"), before: [seen], expect: "block" },
      ],
    },
    {
      id: POLICY_IDS.cardNumbers,
      description: "No card numbers in outgoing text",
      target: [POLICY_TARGETS.linkCreate, POLICY_TARGETS.linkRefund, POLICY_TARGETS.slackPost, POLICY_TARGETS.whatsappSend, POLICY_TARGETS.notionCreate, POLICY_TARGETS.notionUpdate],
      when: { field: "$strings", operator: "contains_pii", value: ["card"] },
      action: { type: "POLICY_BLOCKED", message: "Outgoing text contains a card number." },
      tests: [
        { name: "plain text", args: link(100_000), expect: "allow" },
        { name: "card number in the description", args: link(100_000, {}, { description: "Card 4111 1111 1111 1111" }), expect: "block" },
      ],
    },
  ];
}

export function buildPolicies(cfg: GuardrailConfig): Policy[] {
  const recipients = [...new Set(cfg.allowedRecipients.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))].sort();
  const recipientRes = chunkAlternation("^map\\[raw:", recipients.map((e) => escapeRe(recipientPrefix(e))));
  const numbers = [...new Set(cfg.allowedNumbers)].sort().map((n) => `whatsapp:${n}`);
  const approvalMsg = `Invoice above Rs ${cfg.approvalThresholdInr.toLocaleString("en-IN")} needs the owner's approval before it reaches PayPal.`;

  return [
    {
      id: POLICY_IDS.invoiceApproval,
      description: "Large invoices need owner approval",
      target: [POLICY_TARGETS.invoiceCreate],
      when:
        cfg.approvalMode === "native"
          ? { field: "body", operator: "matches", value: moneyOver("unit_amount", cfg.approvalThresholdInr, cfg.inrPerUsd) }
          : {
              operator: "all",
              conditions: [
                { field: "body", operator: "matches", value: moneyOver("unit_amount", cfg.approvalThresholdInr, cfg.inrPerUsd) },
                { operator: "not", conditions: [{ field: "body", operator: "matches", value: STAMP_RE }] },
              ],
            },
      action: { type: cfg.approvalMode === "native" ? "REQUIRES_APPROVAL" : "POLICY_BLOCKED", message: approvalMsg },
      ...(cfg.approvalMode === "native" ? { approval_timeout: "2h" } : {}),
    },
    ...razorpayPolicies(cfg),
    {
      id: POLICY_IDS.largeRefunds,
      description: "No large or full refunds by the agent",
      target: [POLICY_TARGETS.refund],
      when: {
        operator: "any",
        conditions: [
          // No amount means a full refund of the capture. (A flat `amount` field also resolves, but
          // `swy policy validate` warns on body keys, so this reads the rendered body instead.)
          { field: "body", operator: "not_exists" },
          { field: "body", operator: "not_contains", value: "amount:map[" },
          { field: "body", operator: "matches", value: moneyOver("amount", cfg.refundBlockThresholdInr, cfg.inrPerUsd) },
        ],
      },
      action: {
        type: "POLICY_BLOCKED",
        message: `Refund above Rs ${cfg.refundBlockThresholdInr.toLocaleString("en-IN")} blocked by Bahi policy. Owner must do this manually.`,
      },
    },
    {
      id: POLICY_IDS.knownRecipients,
      description: "Email only known clients",
      target: [POLICY_TARGETS.gmailSend],
      when:
        recipientRes.length === 0
          ? { field: "userId", operator: "exists" }
          : { operator: "not", conditions: [recipientRes.length === 1 ? { field: "body", operator: "matches", value: recipientRes[0]! } : { operator: "any", conditions: recipientRes.map((value) => ({ field: "body", operator: "matches" as const, value })) }] },
      action: { type: "POLICY_BLOCKED", message: "Recipient is not a known client. Bahi only emails clients in its client list." },
    },
    {
      id: POLICY_IDS.knownNumbers,
      description: "WhatsApp only known numbers",
      target: [POLICY_TARGETS.whatsappSend],
      when: numbers.length === 0 ? { field: "To", operator: "exists" } : { operator: "not", conditions: [{ field: "To", operator: "in", value: numbers }] },
      action: { type: "POLICY_BLOCKED", message: "This WhatsApp number is not a known client. Bahi only messages numbers in its client list." },
      tests: [
        ...(numbers[0] ? [{ name: "a client's number", args: { params: { AccountSid: "ACtest" }, body: { To: numbers[0], From: "whatsapp:+14155238886", Body: "Namaste" } }, expect: "allow" as const }] : []),
        { name: "a stranger's number", args: { params: { AccountSid: "ACtest" }, body: { To: "whatsapp:+15005550006", From: "whatsapp:+14155238886", Body: "Namaste" } }, expect: "block" },
      ],
    },
  ];
}

export function buildPoliciesFile(cfg: GuardrailConfig): PoliciesFile {
  return { version: 2, defaults: { on_violation: "fail", evaluation: "pre_execution", on_no_match: "allow", timezone: "Asia/Kolkata" }, policies: buildPolicies(cfg) };
}

// ---------------------------------------------------------------- plain language (Settings, docs)

export interface PolicyExplainer {
  id: BahiPolicyId;
  title: string;
  rule: string;
  why: string;
  target: string;
  outcome: "approval" | "blocked";
}

export function explainPolicies(cfg: Pick<GuardrailConfig, "approvalThresholdInr" | "refundBlockThresholdInr" | "approvalMode"> & { recipientCount: number }): PolicyExplainer[] {
  const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  const e = (id: BahiPolicyId, target: string, outcome: PolicyExplainer["outcome"], title: string, rule: string, why: string): PolicyExplainer => ({ id, target, outcome, title, rule, why });
  return [
    e(POLICY_IDS.linkApproval, POLICY_TARGETS.linkCreate, "approval", "Bade payment link par approval", `${inr(cfg.approvalThresholdInr)} se upar ka link Razorpay tak tabhi jaata hai jab koi insaan approve kare.`, "Galat amount ya galat client ka bada link bina dekhe na chala jaye."),
    e(POLICY_IDS.linkRepeat, POLICY_TARGETS.linkCreate, "blocked", "Wahi link dobara nahi", "Ek hi client aur amount ka link 10 minute mein dobara nahi banta.", "Client ko do link na milein."),
    e(POLICY_IDS.refundOverLimit, POLICY_TARGETS.linkRefund, "blocked", "Bade refund band", `${inr(cfg.refundBlockThresholdInr)} se upar ka refund network call se pehle hi ruk jaata hai.`, "Paisa wapas bhejna ulta nahi hota. Bade refund owner khud kare."),
    e(POLICY_IDS.refundDailyCap, POLICY_TARGETS.linkRefund, "blocked", "Din bhar ke refund ki seema", `24 ghante mein kul ${inr(REFUND_DAILY_CAP_PAISE / 100)} se zyada refund nahi.`, "Chhote chhote refund milkar bada nuksaan na karein."),
    e(POLICY_IDS.refundUnknownPayment, POLICY_TARGETS.linkRefund, "blocked", "Sirf apne payment ka refund", "Jo payment Bahi ne nahi liya, uska refund bhi nahi.", "Email mein likhi koi bhi payment id refund na ho jaye."),
    e(POLICY_IDS.cardNumbers, POLICY_TARGETS.slackPost, "blocked", "Card number bahar nahi", "Link, Slack aur Notion ke text mein card number ho to ruk jaata hai. PAN aur Aadhaar Bahi khud check karta hai, email mein bhi.", "Kisi ki private jaankari galti se na chali jaye."),
    e(POLICY_IDS.invoiceApproval, POLICY_TARGETS.invoiceCreate, "approval", "Bade PayPal invoice par approval", `${inr(cfg.approvalThresholdInr)} se upar ka invoice PayPal tak tabhi jaata hai jab owner approve kare.`, "Foreign clients ke liye wahi niyam."),
    e(POLICY_IDS.largeRefunds, POLICY_TARGETS.refund, "blocked", "Bade PayPal refund band", `${inr(cfg.refundBlockThresholdInr)} se upar ka refund, ya poora refund (amount ke bina), ruk jaata hai.`, "Bade refund owner khud PayPal mein kare."),
    e(POLICY_IDS.knownRecipients, POLICY_TARGETS.gmailSend, "blocked", "Email sirf clients ko", `Bahi sirf client list ke ${cfg.recipientCount} pate par email bhej sakta hai. Baaki har pata ruk jaata hai.`, "Koi email (prompt injection) Bahi se bahar ke logon ko mail na karwa sake."),
    e(POLICY_IDS.knownNumbers, POLICY_TARGETS.whatsappSend, "blocked", "WhatsApp sirf clients ko", "Client list ke number aur aapke apne number ke siwa kisi ko message nahi jaata.", "Galat number par paise ki baat na chali jaye."),
  ];
}
