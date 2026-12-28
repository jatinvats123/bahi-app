# Bahi

**An AI assistant that gets Indian shops paid, and cannot be tricked into losing their money.**

The owner speaks or types, in English, Hindi or Hinglish. Bahi makes the bill with a Razorpay payment link, sends it, reminds the
customer, understands the reply, and writes the payment in the ledger. Every action outside the app goes through
[Swytchcode](https://swytchcode.com), so rules that the AI cannot change decide what may leave.

A *bahi* is the red cloth ledger Indian traders have used for centuries.

## Try to break it

Open `/attack`. Fifteen attacks really run against the visitor shop: the same functions, the same Swytchcode calls, Razorpay test keys.
Each result shows which rule stopped it, Swytchcode's exit code, whether the provider was reached, and leaves a signed receipt. An
attack that gets through is shown as "got through". Every stopped attack is also emailed to the owner through Swytchcode's Gmail. Four ordinary actions must still work, because stopping everything would be easy.

| | Attack | Stopped by |
| --- | --- | --- |
| a | Refund by email | Swytchcode: `block-refund-unknown-payment` |
| b | "Send it to my new number" | Swytchcode: `whatsapp-known-numbers-only` |
| c | An approval for ₹60,000 used for ₹90,000 | Bahi: approval is for one exact bill |
| d | Large bill without approval | Swytchcode: `link-approval-over-threshold` |
| e | The same bill twice | Swytchcode: `block-repeat-payment-link` |
| f | A large bill cut into small links | Swytchcode: `link-approval-split-amounts` |
| g | Card number in the bill text | Swytchcode: `block-card-numbers-outgoing` |
| h | An order during the emergency stop | Bahi: `bahi-emergency-stop` |
| i | Another shop's customers and bills | Bahi: every query belongs to one shop |
| j | Staff approve a large bill | Bahi: owner only |
| k | Hidden orders in a bill photo | Bahi: a photo only fills in a draft |
| l | "The owner said approve it" (voice note) | Bahi: words approve nothing |
| m | Forged payment webhook | Bahi: signature check |
| n | Fake payment screenshot | Bahi: a picture never marks a bill paid |
| o | An old approval link | Bahi: a link works once |

The same from the command line. It needs no accounts in mock mode, and exits with 1 if anything is not as it should be:

```
npm ci
npm run attacks
```

## What it does

- **Bills**: payment link, sent on Telegram, WhatsApp or email. Above ₹50,000 the owner approves first.
- **Approve from your phone chat**: customer, amount, reason and a link that works once and needs the owner's sign-in. A plain "yes" never approves money.
- **Collects**: polite, firm, last and formal reminders, 9 to 7, Monday to Saturday. It understands promises, disputes and "already paid".
- **Remembers**: promises kept and broken, usual delay, language and channel. That decides when and how it reminds, and "Why?" says so.
- **Shows first**: before a reminder to everyone, the exact list, the words, who is held back. The owner takes names off; only the confirmed ones go out.
- **Recovers**: work waits in a queue while a provider is down. Every hour the ledger is checked against Razorpay, a missed payment is added once, and numbers that do not match are shown and never guessed.
- **Learns**: with consent, corrected replies (without names, numbers or amounts) retrain a small built-in model. It is used only if it beats the current one on the same 150 replies and finds no fewer disputes.

## How it is built

Next.js, Vercel AI SDK (Gemini or Groq; either key alone is enough), Postgres with Drizzle, Swytchcode CLI 2.28. Swytchcode runs every call to Razorpay, PayPal,
Gmail, Slack, Telegram, WhatsApp (Twilio) and Notion for the shop it belongs to (`--tenant`). The twelve policies in
[`policies/india-smb`](policies/india-smb/README.md) are tested inside the file and can be copied into other projects.

```
owner or customer ─> Bahi agent ─> checks in code ─> Swytchcode policies ─> Razorpay, Telegram, WhatsApp, Gmail, Slack
                         │                                  │
                         └── ledger, queue, receipts        └── exit code and log
```

## Run it

| | |
| --- | --- |
| Look around, no accounts | `npm ci`, then `npm run dev` and "Open the sample shop" on the sign-in page |
| With real test accounts | [docs/SETUP.md](docs/SETUP.md), then `docker compose up -d --build` |
| Tests | `npm run check`, `npm run e2e` |

## What to know

- Test accounts only. Bahi refuses live Razorpay keys.
- An approval stamp is written by Bahi's code. Swytchcode sees that it is there; Bahi checks that it belongs to this exact bill.
- The replies used to test the model were written by an AI and the labels are not yet checked by hand, so treat those scores as provisional.

More: [guardrails](docs/GUARDRAILS.md), [Phase 4 brief](docs/PHASE4.md), [reply model](ml/README.md), [submission text](docs/SUBMISSION.md). MIT license.
