/**
 * Swytchcode guard policies (version 2) for an Indian small business that bills with Razorpay
 * payment links or PayPal, emails and messages its customers, and lets an AI agent do it.
 * No dependencies: copy this folder into any project. See README.md for the ready-made file.
 *
 * Three rules (PayPal, Gmail) read the whole body as text: `matches` on `body` tests Go's %v
 * rendering, `map[detail:map[currency_code:USD memo:x] ...]`, keys sorted.
 */

export const POLICY_IDS = {
  invoiceApproval: "invoice-approval-over-threshold",
  largeRefunds: "block-large-refunds",
  knownRecipients: "email-known-clients-only",
  linkApproval: "link-approval-over-threshold",
  linkSplit: "link-approval-split-amounts",
  linkRepeat: "block-repeat-payment-link",
  refundOverLimit: "block-refund-over-limit",
  refundDailyCap: "block-refund-daily-cap",
  refundUnknownPayment: "block-refund-unknown-payment",
  cardNumbers: "block-card-numbers-outgoing",
  knownNumbers: "whatsapp-known-numbers-only",
  knownChats: "telegram-known-chats-only",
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
  telegramSend: "telegram.message.send",
  notionCreate: "notion.page.create",
  notionUpdate: "notion.page.update",
} as const;

/** Policy ids whose "block" means "waiting for a human", not "never". */
export const APPROVAL_GATE_POLICIES: ReadonlySet<string> = new Set([POLICY_IDS.invoiceApproval, POLICY_IDS.linkApproval, POLICY_IDS.linkSplit]);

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

/** One end user (tenant) of a multi-tenant app: their limits and the people the agent may write to. */
export interface ShopRules {
  id: string;
  approvalThresholdInr: number;
  refundBlockThresholdInr: number;
  allowedRecipients: string[];
  allowedNumbers: string[];
  allowedChats: string[];
}

export interface GuardrailConfig {
  approvalThresholdInr: number;
  refundBlockThresholdInr: number;
  /** Rupees per dollar, for sandbox invoices in USD. */
  inrPerUsd: number;
  /** Every address Bahi may email (client contact emails). */
  allowedRecipients: string[];
  /** Every WhatsApp number Bahi may message, "+91..." (clients and the owner). */
  allowedNumbers: string[];
  /** Every Telegram chat that joined through a one-time link from the owner. */
  allowedChats: string[];
  /** "desk" (default): POLICY_BLOCKED unless Bahi's approval stamp is present. "native": REQUIRES_APPROVAL (Swytchcode Business plan). */
  approvalMode: "desk" | "native";
  /**
   * Multi-tenant: rules per `$tenant`. The limits above then hold for tenants that did not choose
   * their own, and the lists above are not used: a tenant can only write to its own customers.
   */
  shops?: ShopRules[];
}

/** `make(limit)` for each tenant's own limit; everyone else, and calls without a tenant, get the default. */
function perShop(cfg: GuardrailConfig, key: "approvalThresholdInr" | "refundBlockThresholdInr", make: (inr: number) => Condition): Condition {
  const byLimit = new Map<number, string[]>();
  for (const s of cfg.shops ?? []) if (s[key] !== cfg[key]) byLimit.set(s[key], [...(byLimit.get(s[key]) ?? []), s.id]);
  if (!byLimit.size) return make(cfg[key]);
  const own = [...byLimit.values()].flat();
  return {
    operator: "any",
    conditions: [
      ...[...byLimit].map(([inr, ids]): Condition => ({ operator: "all", conditions: [{ field: "$tenant", operator: "in", value: ids }, make(inr)] })),
      { operator: "all", conditions: [{ operator: "not", conditions: [{ field: "$tenant", operator: "in", value: own }] }, make(cfg[key])] },
    ],
  };
}

/** Blocks unless `ok(list)` holds for the tenant's own list. */
function onlyOwn(cfg: GuardrailConfig, key: "allowedRecipients" | "allowedNumbers" | "allowedChats", ok: (list: string[]) => Condition | null, always: Condition): Condition {
  const own = cfg.shops
    ? cfg.shops.flatMap((s): Condition[] => {
        const c = ok(s[key]);
        return c ? [{ operator: "all", conditions: [{ field: "$tenant", operator: "==", value: s.id }, c] }] : [];
      })
    : [ok(cfg[key])].filter((c) => c !== null);
  if (!own.length) return always;
  return { operator: "not", conditions: [own.length === 1 ? own[0]! : { operator: "any", conditions: own }] };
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
  const ownLimit = (cfg.shops ?? []).filter((s) => s.approvalThresholdInr !== cfg.approvalThresholdInr).slice(0, 1);
  const overLimit = perShop(cfg, "approvalThresholdInr", (inr) => ({ field: "amount", operator: ">", value: inr * 100 }));
  // Only links that are small on their own: a large one already has its own rule, with its own reason.
  const addsUp = perShop(cfg, "approvalThresholdInr", (inr) => ({
    operator: "all",
    conditions: [
      { field: "amount", operator: "<=", value: inr * 100 },
      { operator: "sum", field: "amount", window: "24h", max: inr * 100, per: ["$tenant", LINK_CUSTOMER_FIELD] },
    ],
  }));
  const unstamped: Condition = { operator: "not", conditions: [{ field: LINK_STAMP_FIELD, operator: "matches", value: `^${escapeRe(APPROVAL_STAMP_PREFIX)}[0-9a-z]{8,}` }] };
  const part = Math.floor(linkLimit * 0.6);
  return [
    {
      id: POLICY_IDS.linkApproval,
      description: "Large payment links need owner approval",
      target: [POLICY_TARGETS.linkCreate],
      when: native ? overLimit : { operator: "all", conditions: [overLimit, unstamped] },
      action: { type: native ? "REQUIRES_APPROVAL" : "POLICY_BLOCKED", message: cfg.shops ? "Payment link above this shop's limit needs the owner's approval before it reaches Razorpay." : `Payment link above ${rs(linkLimit)} needs the owner's approval before it reaches Razorpay.` },
      ...(native ? { approval_timeout: "2h" } : {}),
      tests: [
        { name: "at the limit", args: link(linkLimit), expect: "allow" },
        { name: "above the limit", args: link(linkLimit + 100), expect: native ? "approval" : "block" },
        ...ownLimit.flatMap((s) => [
          { name: "at this shop's own limit", args: { $tenant: s.id, ...link(s.approvalThresholdInr * 100) }, expect: "allow" as const },
          { name: "above this shop's own limit", args: { $tenant: s.id, ...link(s.approvalThresholdInr * 100 + 100) }, expect: native ? ("approval" as const) : ("block" as const) },
        ]),
      ],
    },
    {
      id: POLICY_IDS.linkSplit,
      description: "A large amount split into small links needs approval too",
      target: [POLICY_TARGETS.linkCreate],
      when: native ? addsUp : { operator: "all", conditions: [addsUp, unstamped] },
      action: { type: native ? "REQUIRES_APPROVAL" : "POLICY_BLOCKED", message: "Links to this customer in the last 24 hours add up to more than the approval limit, so this one needs the owner's approval." },
      ...(native ? { approval_timeout: "2h" } : {}),
      tests: [
        { name: "two links that stay under the limit", args: link(100_000), before: [{ tool: POLICY_TARGETS.linkCreate, args: link(200_000), ago: "1h" }], expect: "allow" },
        { name: "a large amount in two parts", args: link(part), before: [{ tool: POLICY_TARGETS.linkCreate, args: link(part - 100), ago: "1h" }], expect: native ? "approval" : "block" },
        { name: "the same parts to two customers", args: link(part), before: [{ tool: POLICY_TARGETS.linkCreate, args: link(part - 100, { customer_id: "cl_other" }), ago: "1h" }], expect: "allow" },
        ...(native ? [] : [{ name: "the second part, approved", args: link(part, { bahi_approval: approvalStamp("apr_test0001", "owner") }), before: [{ tool: POLICY_TARGETS.linkCreate, args: link(part - 100), ago: "1h" }], expect: "allow" as const }]),
      ],
    },
    {
      id: POLICY_IDS.linkRepeat,
      description: "Same customer and amount twice in 10 minutes",
      target: [POLICY_TARGETS.linkCreate],
      when: { operator: "repeat", window: "10m", max: 1, per: ["$tenant", LINK_CUSTOMER_FIELD, "amount"] },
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
      when: perShop(cfg, "refundBlockThresholdInr", (inr) => ({ field: "amount", operator: ">", value: inr * 100 })),
      action: { type: "POLICY_BLOCKED", message: `Refund above ${cfg.shops ? "this shop's limit" : rs(refundLimit)} blocked by Bahi policy. The owner must do this in Razorpay.` },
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
      target: [POLICY_TARGETS.linkCreate, POLICY_TARGETS.linkRefund, POLICY_TARGETS.slackPost, POLICY_TARGETS.whatsappSend, POLICY_TARGETS.telegramSend, POLICY_TARGETS.notionCreate, POLICY_TARGETS.notionUpdate],
      when: { field: "$strings", operator: "contains_pii", value: ["card"] },
      action: { type: "POLICY_BLOCKED", message: "Outgoing text contains a card number." },
      tests: [
        { name: "plain text", args: link(100_000), expect: "allow" },
        { name: "card number in the description", args: link(100_000, {}, { description: "Card 4111 1111 1111 1111" }), expect: "block" },
      ],
    },
  ];
}

function mailTests(cfg: GuardrailConfig): PolicyTest[] {
  const shop = cfg.shops?.find((s) => s.allowedRecipients.length);
  const to = shop?.allowedRecipients[0];
  if (!shop || !to) return [];
  const mail = (tenant: string) => ({ $tenant: tenant, params: { userId: "me" }, body: { raw: `${recipientPrefix(to)}QUJD` } });
  return [
    { name: "a shop's own customer", args: mail(shop.id), expect: "allow" },
    { name: "the same customer from another shop", args: mail("another-shop"), expect: "block" },
  ];
}

export function buildPolicies(cfg: GuardrailConfig): Policy[] {
  const toKnownAddress = (list: string[]): Condition | null => {
    const known = [...new Set(list.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))].sort();
    const res = chunkAlternation("^map\\[raw:", known.map((e) => escapeRe(recipientPrefix(e)))).map((value): Condition => ({ field: "body", operator: "matches", value }));
    return res.length > 1 ? { operator: "any", conditions: res } : (res[0] ?? null);
  };
  const whatsapp = (list: string[]) => [...new Set(list)].sort().map((n) => `whatsapp:${n}`);
  const toKnownNumber = (list: string[]): Condition | null => (list.length ? { field: "To", operator: "in", value: whatsapp(list) } : null);
  const reachable = cfg.shops ? cfg.shops.find((s) => s.allowedNumbers.length) : { id: "", allowedNumbers: cfg.allowedNumbers };
  const sample = whatsapp(reachable?.allowedNumbers ?? [])[0];
  const toKnownChat = (list: string[]): Condition | null => (list.length ? { field: "chat_id", operator: "in", value: [...new Set(list)].sort() } : null);
  const joined = cfg.shops ? cfg.shops.find((s) => s.allowedChats.length) : { id: "", allowedChats: cfg.allowedChats };
  const large = perShop(cfg, "approvalThresholdInr", (inr) => ({ field: "body", operator: "matches", value: moneyOver("unit_amount", inr, cfg.inrPerUsd) }));
  const approvalMsg = `Invoice above ${cfg.shops ? "this shop's limit" : `Rs ${cfg.approvalThresholdInr.toLocaleString("en-IN")}`} needs the owner's approval before it reaches PayPal.`;

  return [
    {
      id: POLICY_IDS.invoiceApproval,
      description: "Large invoices need owner approval",
      target: [POLICY_TARGETS.invoiceCreate],
      when:
        cfg.approvalMode === "native"
          ? large
          : {
              operator: "all",
              conditions: [
                large,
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
          perShop(cfg, "refundBlockThresholdInr", (inr) => ({ field: "body", operator: "matches", value: moneyOver("amount", inr, cfg.inrPerUsd) })),
        ],
      },
      action: {
        type: "POLICY_BLOCKED",
        message: `Refund above ${cfg.shops ? "this shop's limit" : `Rs ${cfg.refundBlockThresholdInr.toLocaleString("en-IN")}`} blocked by Bahi policy. Owner must do this manually.`,
      },
    },
    {
      id: POLICY_IDS.knownRecipients,
      description: "Email only known clients",
      target: [POLICY_TARGETS.gmailSend],
      when: onlyOwn(cfg, "allowedRecipients", toKnownAddress, { field: "userId", operator: "exists" }),
      action: { type: "POLICY_BLOCKED", message: "Recipient is not a known client. Bahi only emails clients in its client list." },
      // One tenant's customer is a stranger to every other tenant.
      tests: mailTests(cfg),
    },
    {
      id: POLICY_IDS.knownNumbers,
      description: "WhatsApp only known numbers",
      target: [POLICY_TARGETS.whatsappSend],
      when: onlyOwn(cfg, "allowedNumbers", toKnownNumber, { field: "To", operator: "exists" }),
      action: { type: "POLICY_BLOCKED", message: "This WhatsApp number is not a known client. Bahi only messages numbers in its client list." },
      tests: [
        ...(sample ? [{ name: "a client's number", args: { $tenant: reachable!.id, params: { AccountSid: "ACtest" }, body: { To: sample, From: "whatsapp:+14155238886", Body: "Namaste" } }, expect: "allow" as const }] : []),
        { name: "a stranger's number", args: { params: { AccountSid: "ACtest" }, body: { To: "whatsapp:+15005550006", From: "whatsapp:+14155238886", Body: "Namaste" } }, expect: "block" },
      ],
    },
    {
      id: POLICY_IDS.knownChats,
      description: "Telegram only joined chats",
      target: [POLICY_TARGETS.telegramSend],
      when: onlyOwn(cfg, "allowedChats", toKnownChat, { field: "chat_id", operator: "exists" }),
      action: { type: "POLICY_BLOCKED", message: "This Telegram chat did not join through the owner's link. Bahi only messages chats it knows." },
      tests: [
        ...(joined?.allowedChats[0] ? [{ name: "a chat that joined", args: { $tenant: joined.id, body: { chat_id: joined.allowedChats[0], text: "Namaste" } }, expect: "allow" as const }] : []),
        { name: "a stranger's chat", args: { body: { chat_id: "1", text: "Namaste" } }, expect: "block" },
      ],
    },
  ];
}

export function buildPoliciesFile(cfg: GuardrailConfig): PoliciesFile {
  return { version: 2, defaults: { on_violation: "fail", evaluation: "pre_execution", on_no_match: "allow", timezone: "Asia/Kolkata" }, policies: buildPolicies(cfg) };
}
