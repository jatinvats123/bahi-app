# Swytchcode policies for an Indian small business

Twelve version-2 guard policies for an AI agent that bills with Razorpay payment links or PayPal and writes to customers by Gmail,
WhatsApp (Twilio), Telegram and Slack. Swytchcode checks them before every call, so the agent cannot get around them.

| Policy | What it does | Default |
| --- | --- | --- |
| `link-approval-over-threshold` | Holds a large Razorpay link until a person approves | above ₹50,000 |
| `link-approval-split-amounts` | Holds a link when links to one customer add up past the same limit | 24 hours |
| `block-repeat-payment-link` | Stops the same customer and amount twice | within 10 minutes |
| `block-refund-over-limit` | Stops a large refund | above ₹10,000 |
| `block-refund-daily-cap` | Stops refunds that add up, for each tenant | ₹25,000 in 24 hours |
| `block-refund-unknown-payment` | Stops a refund of a payment the agent never saw | looks back 30 days |
| `block-card-numbers-outgoing` | Stops card numbers in links, notes, Slack, WhatsApp and Notion | |
| `invoice-approval-over-threshold` | The same approval for PayPal invoices, in INR or USD | above ₹50,000 |
| `block-large-refunds` | Stops large or full PayPal refunds | above ₹10,000 |
| `email-known-clients-only` | Gmail only to listed customers | |
| `whatsapp-known-numbers-only` | WhatsApp only to listed numbers | |
| `telegram-known-chats-only` | Telegram only to chats that joined through the owner's one-time link | no chat is listed |

## Use it

**One business.** Copy [`policies.json`](policies.json) to `.swytchcode/integrations/policies.json`. Change the limits, the WhatsApp
numbers and the email patterns (they are for placeholder customers), then run `swy policy validate`. Needs swytchcode 2.28 or newer.

**Many businesses in one app.** Build the file from code. Each tenant gets its own limits and its own customer list through
`$tenant`, and everyone else gets the defaults:

```ts
import { buildPoliciesFile } from "./india-smb";

const file = buildPoliciesFile({
  approvalThresholdInr: 50_000,
  refundBlockThresholdInr: 10_000,
  inrPerUsd: 83,
  allowedRecipients: [],
  allowedNumbers: [],
  allowedChats: [],
  approvalMode: "native", // or "desk"
  shops: [{ id: "shop_1", approvalThresholdInr: 20_000, refundBlockThresholdInr: 5_000, allowedRecipients: ["ravi@example.com"], allowedNumbers: ["+919812345678"], allowedChats: ["123456789"] }],
});
```

`index.ts` has no dependencies.

## What to know

- **Approval.** `native` uses Swytchcode's `REQUIRES_APPROVAL` (Business plan). `desk` blocks the call unless your app added a stamp,
  `Bahi approval apr_...`, to the link's notes. Your code must write that stamp after a real approval, never the model.
- **Email.** Gmail's `raw` field is base64, so the rule matches its beginning. Write the `To:` line first with `alignedToLine()`.
- **PAN and Aadhaar** are not covered: `contains_pii` does not know them. Bahi checks them in code (`src/lib/guardrails/pii.ts`).
- **Tool ids** for Razorpay, Twilio and Telegram belong to the hand-written providers in `.swytchcode/integrations/`.
