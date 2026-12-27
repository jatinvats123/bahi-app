# Bahi guardrails

Every action runs through Swytchcode, and its policies are checked before any network call. They are generated from
[`policies/india-smb`](../policies/india-smb/README.md) (version 2, timezone Asia/Kolkata), which others can reuse. Bahi writes
`.swytchcode/integrations/policies.json` again whenever a shop changes a limit or a customer, checks it with `swy policy validate`, and
puts the old file back if Swytchcode would not accept the new one. `npm run policies:sync` does the same by hand.

Every shop has its own part of the file through `$tenant`: its own approval and refund limits (Trust page, owner only, never above
₹2,00,000 and ₹25,000) and its own customers. A customer of one shop is a stranger to every other shop. The daily refund cap and the
repeat rule count per shop.

| Policy | Stops |
| --- | --- |
| `link-approval-over-threshold` | A payment link above 50,000 without the owner's approval |
| `link-approval-split-amounts` | Links to one client that add up to more than 50,000 in 24 hours without approval |
| `block-repeat-payment-link` | The same client and amount twice in 10 minutes |
| `block-refund-over-limit` | A refund above 10,000 |
| `block-refund-daily-cap` | Refunds above 25,000 in 24 hours, per `$tenant` |
| `block-refund-unknown-payment` | A refund of a payment Bahi did not collect |
| `block-card-numbers-outgoing` | A card number in a link, refund note, Slack message or Notion row |
| `invoice-approval-over-threshold` | A PayPal invoice above 50,000 without approval |
| `block-large-refunds` | A PayPal refund above 10,000, or a full one |
| `email-known-clients-only` | Email to anyone who is not a customer of that shop |
| `whatsapp-known-numbers-only` | WhatsApp to a number that is not in that shop's list |
| `telegram-known-chats-only` | Telegram to a chat that did not open a one-time link from that shop's owner |

## Checked in Bahi's code as well

- **PAN and Aadhaar.** `contains_pii` does not know them. `pii.ts` finds a PAN by its pattern with word boundaries (so a GSTIN
  passes) and an Aadhaar by its Verhoeff digit. One phone number in ten also passes that checksum, so an unspaced 12-digit
  number that starts 91 and then 6 to 9 counts as a phone. An Aadhaar written that way would be missed.
- **Email text** is checked before encoding, because a policy only sees base64.
- **Refunds** need the owner's own words, one per command, and a payment that is in Bahi's payments table.
- **Paid** is set only by a signed Razorpay webhook, by the hourly check finding the same payment at Razorpay, or by the owner saying so.

`returned_by` works because a job fetches every paid link through Swytchcode, which shows the kernel its payment id. It
looks back 30 days, so older payments must be refunded by the owner in Razorpay.

## Approval

`APPROVAL_MODE=desk` (default): the policy blocks a large call that has no approval stamp. Bahi asks on its own screen (and in
Slack), waits, and on approval sends the same call with the stamp. The stamp is written by code, never by the model. Swytchcode sees only that
a stamp is there, so `bind.ts` checks it right before the call: approved by this shop's owner, for this bill, customer and amount, and
not used yet.

The owner can also decide through a link in Telegram or WhatsApp. It works once, ends with the approval, and needs the owner's sign-in. Opening
it changes nothing, and "yes" in the chat approves nothing.

`APPROVAL_MODE=native`: the policy is `REQUIRES_APPROVAL`, valid for 2 hours. Swytchcode exits 7, asks the approver and runs the
call itself. Bahi stores the invoice as waiting, and a job looks for the link by `referenceId`. It never creates it again.
Needs a Swytchcode Business plan.

## Exit codes

0 done, 3 sign-in needed, 6 blocked, 7 waiting for approval (not a failure). Anything else is a failure.

## A busy provider

HTTP 429 means the call was not taken. Reads and other calls are tried again after 1, 2 and 5 seconds. A new payment link is not:
Swytchcode counts the refused call, so trying again at once would be stopped as a repeat. It waits in the queue instead. Razorpay calls
also start 0.9 seconds apart.

A Razorpay **test** account can make 30 payment links in all, and cancelling does not give one back. Bahi says so plainly and does not
retry. The attack lab makes three links once and checks those afterwards.

## A lost reply

If Razorpay does not answer, Bahi looks the link up by `referenceId`. Found: use it. Not found: the invoice stays a draft and
a job looks again after 11 minutes (just past the repeat rule) before creating anything.

## Emergency stop

One switch per tenant (`settings.stopped`). `stopProblem()` runs immediately before every external call, after all other checks. While it is on, every call that sends, creates, changes or moves money is refused with `bahi-emergency-stop`; reads still work. If the switch cannot be read, the call is refused too. Queued jobs wait and continue after the restart, and every reminder checks its bill again first.
