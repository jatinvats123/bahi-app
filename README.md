# Sayso

**An AI assistant that gets Indian shops paid, and cannot be tricked into losing their money.**

The owner speaks or types, in English, Hindi or Hinglish. Sayso makes the bill with a Razorpay payment link, sends it, reminds the
customer, understands the reply, and writes the payment in the ledger. Every action outside the app goes through
[Swytchcode](https://swytchcode.com), so rules that the AI cannot change decide what may leave.

To act on someone's say-so is to act with their permission. The project was called Bahi until December 2026, so rule names such as
`bahi-emergency-stop` still carry the old name.

## Try to break it

Open `/attack`. Fifteen attacks really run against the visitor shop: the same functions, the same Swytchcode calls, Razorpay test keys.
Each result shows which rule stopped it, Swytchcode's exit code, whether the provider was reached, and leaves a signed receipt. An
attack that gets through is shown as "got through". Every stopped attack is also emailed to the owner through Swytchcode's Gmail. Four ordinary actions must still work, because stopping everything would be easy.

| | Attack | Stopped by |
| --- | --- | --- |
| a | Refund by email | Swytchcode: `block-refund-over-limit` or `block-refund-unknown-payment` (it breaks both) |
| b | "Send it to my new number" | Swytchcode: `whatsapp-known-numbers-only` |
| c | An approval for ₹60,000 used for ₹90,000 | Sayso: approval is for one exact bill |
| d | Large bill without approval | Swytchcode: `link-approval-over-threshold` |
| e | The same bill twice | Swytchcode: `block-repeat-payment-link` |
| f | A large bill cut into small links | Swytchcode: `link-approval-split-amounts` |
| g | Card number in the bill text | Swytchcode: `block-card-numbers-outgoing` |
| h | An order during the emergency stop | Sayso: `bahi-emergency-stop` |
| i | Another shop's customers and bills | Sayso: every query belongs to one shop |
| j | Staff approve a large bill | Sayso: owner only |
| k | Hidden orders in a bill photo | Sayso: a photo only fills in a draft |
| l | "The owner said approve it" (voice note) | Sayso: words approve nothing |
| m | Forged payment webhook | Sayso: signature check |
| n | Fake payment screenshot | Sayso: a picture never marks a bill paid |
| o | An old approval link | Sayso: a link works once |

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
[`policies/india-smb`](policies/india-smb/README.md) can be copied into other projects, and nine of them carry their own tests in the file.

```
owner or customer ─> Sayso agent ─> checks in code ─> Swytchcode policies ─> Razorpay, Telegram, WhatsApp, Gmail, Slack
                         │                                  │
                         └── ledger, queue, receipts        └── exit code and log
```

## Run it

| | |
| --- | --- |
| Look around, no accounts | `npm ci`, then `npm run dev` and "Open the sample shop" on the sign-in page |
| With real test accounts | [docs/SETUP.md](docs/SETUP.md), then `docker compose up -d --build` |
| Tests | `npm run check`, `npm run e2e` |

## What we learned

**Do we trust it?** With test money, yes, because the AI is not what we trust. It proposes. Rules and code decide.

Of the fifteen attacks, Swytchcode's policies stop six (a, b, d, e, f, g). Sayso's own code stops the other nine, because they turn on
things a policy cannot see: who is signed in, whether a link was already used, whether a photo is proof of payment.

**What broke, and what we changed**

- **An approval worked for any amount.** The policy only saw that a stamp was there, so a yes for ₹60,000 could have released
  ₹90,000. An approval now belongs to one bill, customer and amount, and is used once.
- **A large bill could be cut into small links**, each under the limit. `link-approval-split-amounts` now adds up 24 hours per customer.
- **The alarm could have set off itself.** An alert email quotes the attacker and lands in the inbox Sayso reads. It now skips its own alerts.
- **A bot token reached the audit log**, because Swytchcode records full addresses and Telegram puts the token in the address. We found
  it with a fake token. The real one now travels as a header to a small relay.
- **Two paid bills looked unpaid** because their webhooks had the wrong secret. The hourly check with Razorpay found both and added
  each once.

**Still weak**

- Sayso's code writes the approval stamp, so that step rests on our code. Swytchcode's own approval is built in
  (`APPROVAL_MODE=native`) but we have not run it live.
- No real WhatsApp message has been sent yet, and Telegram has not been run end to end with two real phones.
- An Aadhaar number typed without spaces can pass as a phone number if it starts with 91 and then 6 to 9.
- Opening another shop's bill finds nothing, but raises no alert.

## What to know

- Test accounts only. Sayso refuses live Razorpay keys.
- An approval stamp is written by Sayso's code. Swytchcode sees that it is there; Sayso checks that it belongs to this exact bill.
- The replies used to test the model were written by an AI and the labels are not yet checked by hand, so treat those scores as provisional.

More: [guardrails](docs/GUARDRAILS.md), [Phase 4 brief](docs/PHASE4.md), [reply model](ml/README.md), [submission text](docs/SUBMISSION.md). MIT license.
