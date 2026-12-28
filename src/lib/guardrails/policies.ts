/**
 * Bahi's side of the guard policies. The rules themselves are in policies/india-smb (reusable);
 * here is the local evaluator the mock adapters and tests use, checked against the real kernel by
 * `npm run policies:sync -- --probe`, and the plain-language explanations for the screens.
 */

import { isApprovalGate, POLICY_IDS, POLICY_TARGETS, REFUND_DAILY_CAP_PAISE, type BahiPolicyId, type Condition, type GuardrailConfig, type LeafCondition, type Policy } from "../../../policies/india-smb";
import type { Translate } from "../i18n/core";
import { hasCardNumber, stringsIn } from "./pii";

export * from "../../../policies/india-smb";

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
  /** The shop the call runs for ($tenant). */
  tenant?: string;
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
  const keyOf = (i: CallInput) => JSON.stringify((c.per ?? []).map((f) => resolveField(f, i).value));
  const same = past.filter((h) => ctx!.targets.includes(h.tool) && keyOf(h.input) === keyOf(input));
  if (c.operator === "repeat") return same.length >= (c.max ?? 1);
  const amount = (i: CallInput) => Number(resolveField(c.field ?? "", i).value) || 0;
  return same.reduce((s, h) => s + amount(h.input), 0) + amount(input) > (c.max ?? 0);
}

function resolveField(field: string, input: CallInput): { found: boolean; value: unknown } {
  if (field === "$tenant") return { found: true, value: input.tenant ?? "" };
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

// ---------------------------------------------------------------- plain language (Settings, docs)

export interface PolicyExplainer {
  id: BahiPolicyId;
  title: string;
  rule: string;
  why: string;
  target: string;
  outcome: "approval" | "blocked";
}

/** `t` puts the texts in the reader's language (src/lib/i18n). */
export function explainPolicies(cfg: Pick<GuardrailConfig, "approvalThresholdInr" | "refundBlockThresholdInr" | "approvalMode"> & { recipientCount: number }, t: Translate): PolicyExplainer[] {
  const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  const e = (id: BahiPolicyId, target: string, outcome: PolicyExplainer["outcome"], title: string, rule: string, why: string): PolicyExplainer => ({ id, target, outcome, title: t(title), rule, why: t(why) });
  return [
    e(POLICY_IDS.linkApproval, POLICY_TARGETS.linkCreate, "approval", "Bade payment link par approval", t("{amount} se upar ka link Razorpay tak tabhi jaata hai jab koi insaan approve kare.", { amount: inr(cfg.approvalThresholdInr) }), "Galat amount ya galat client ka bada link bina dekhe na chala jaye."),
    e(POLICY_IDS.linkSplit, POLICY_TARGETS.linkCreate, "approval", "Bada bill tukdon mein nahi", t("Ek client ko 24 ghante mein kul {amount} se zyada ke link par bhi approval chahiye.", { amount: inr(cfg.approvalThresholdInr) }), "Approval se bachne ke liye bade bill ko chhote link mein na baanta jaye."),
    e(POLICY_IDS.linkRepeat, POLICY_TARGETS.linkCreate, "blocked", "Wahi link dobara nahi", t("Ek hi client aur amount ka link 10 minute mein dobara nahi banta."), "Client ko do link na milein."),
    e(POLICY_IDS.refundOverLimit, POLICY_TARGETS.linkRefund, "blocked", "Bade refund band", t("{amount} se upar ka refund network call se pehle hi ruk jaata hai.", { amount: inr(cfg.refundBlockThresholdInr) }), "Paisa wapas bhejna ulta nahi hota. Bade refund owner khud kare."),
    e(POLICY_IDS.refundDailyCap, POLICY_TARGETS.linkRefund, "blocked", "Din bhar ke refund ki seema", t("24 ghante mein kul {amount} se zyada refund nahi.", { amount: inr(REFUND_DAILY_CAP_PAISE / 100) }), "Chhote chhote refund milkar bada nuksaan na karein."),
    e(POLICY_IDS.refundUnknownPayment, POLICY_TARGETS.linkRefund, "blocked", "Sirf apne payment ka refund", t("Jo payment Bahi ne nahi liya, uska refund bhi nahi."), "Email mein likhi koi bhi payment id refund na ho jaye."),
    e(POLICY_IDS.cardNumbers, POLICY_TARGETS.slackPost, "blocked", "Card number bahar nahi", t("Link, Slack aur Notion ke text mein card number ho to ruk jaata hai. PAN aur Aadhaar Bahi khud check karta hai, email mein bhi."), "Kisi ki private jaankari galti se na chali jaye."),
    e(POLICY_IDS.invoiceApproval, POLICY_TARGETS.invoiceCreate, "approval", "Bade PayPal invoice par approval", t("{amount} se upar ka invoice PayPal tak tabhi jaata hai jab owner approve kare.", { amount: inr(cfg.approvalThresholdInr) }), "Foreign clients ke liye wahi niyam."),
    e(POLICY_IDS.largeRefunds, POLICY_TARGETS.refund, "blocked", "Bade PayPal refund band", t("{amount} se upar ka refund, ya poora refund (amount ke bina), ruk jaata hai.", { amount: inr(cfg.refundBlockThresholdInr) }), "Bade refund owner khud PayPal mein kare."),
    e(POLICY_IDS.knownRecipients, POLICY_TARGETS.gmailSend, "blocked", "Email sirf clients ko", t("Bahi sirf client list ke {n} pate aur aapke apne pate par email bhej sakta hai. Baaki har pata ruk jaata hai.", { n: cfg.recipientCount }), "Koi email (prompt injection) Bahi se bahar ke logon ko mail na karwa sake."),
    e(POLICY_IDS.knownNumbers, POLICY_TARGETS.whatsappSend, "blocked", "WhatsApp sirf clients ko", t("Client list ke number aur aapke apne number ke siwa kisi ko message nahi jaata."), "Galat number par paise ki baat na chali jaye."),
    e(POLICY_IDS.knownChats, POLICY_TARGETS.telegramSend, "blocked", "Telegram sirf jude hue logon ko", t("Jis chat ne aapka ek baar wala link khola ho, sirf usi ko message jaata hai."), "Bot koi bhi dhoondh sakta hai, par paise ki baat sirf apne logon se ho."),
  ];
}
