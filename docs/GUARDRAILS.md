# Bahi guardrails

Every action runs through Swytchcode, and its policies are checked before any network call. They are generated from
`src/lib/guardrails/policies.ts` (version 2, timezone Asia/Kolkata). After changing a limit or a client run
`npm run policies:sync`, which writes `.swytchcode/integrations/policies.json` and runs `swy policy validate`. Never edit
that file by hand. [`policies.public.json`](policies.public.json) is the same file built from placeholder clients.

| Policy | Stops |
| --- | --- |
| `link-approval-over-threshold` | A payment link above 50,000 without the owner's approval |
| `block-repeat-payment-link` | The same client and amount twice in 10 minutes |
| `block-refund-over-limit` | A refund above 10,000 |
| `block-refund-daily-cap` | Refunds above 25,000 in 24 hours, per `$tenant` |
| `block-refund-unknown-payment` | A refund of a payment Bahi did not collect |
| `block-card-numbers-outgoing` | A card number in a link, refund note, Slack message or Notion row |
| `invoice-approval-over-threshold` | A PayPal invoice above 50,000 without approval |
| `block-large-refunds` | A PayPal refund above 10,000, or a full one |
| `email-known-clients-only` | Email to anyone who is not a client |

## Checked in Bahi's code as well

- **PAN and Aadhaar.** `contains_pii` does not know them. `pii.ts` finds a PAN by its pattern with word boundaries (so a GSTIN
  passes) and an Aadhaar by its Verhoeff digit. One phone number in ten also passes that checksum, so an unspaced 12-digit
  number that starts 91 and then 6 to 9 counts as a phone. An Aadhaar written that way would be missed.
- **Email text** is checked before encoding, because a policy only sees base64.
- **Refunds** need the owner's own words, one per command, and a payment that is in Bahi's payments table.
- **Paid** is set only by a signed Razorpay webhook or by the owner saying so.

`returned_by` works because a job fetches every paid link through Swytchcode, which shows the kernel its payment id. It
looks back 30 days, so older payments must be refunded by the owner in Razorpay.

## Approval

`APPROVAL_MODE=desk` (default): the policy blocks a large call that has no approval stamp. Bahi asks on its own screen (and in
Slack), waits, and on approval sends the same call with the stamp. The stamp is written by code, never by the model, but
Swytchcode cannot verify who wrote it.

`APPROVAL_MODE=native`: the policy is `REQUIRES_APPROVAL`, valid for 2 hours. Swytchcode exits 7, asks the approver and runs the
call itself. Bahi stores the invoice as waiting, and a job looks for the link by `referenceId`. It never creates it again.
Needs a Swytchcode Business plan.

## Exit codes

0 done, 3 sign-in needed, 6 blocked, 7 waiting for approval (not a failure). Anything else is a failure.

## A lost reply

If Razorpay does not answer, Bahi looks the link up by `referenceId`. Found: use it. Not found: the invoice stays a draft and
a job looks again after 11 minutes (just past the repeat rule) before creating anything.

## Emergency stop

One switch per tenant (`settings.stopped`). `stopProblem()` runs immediately before every external call, after all other checks. While it is on, every call that sends, creates, changes or moves money is refused with `bahi-emergency-stop`; reads still work. If the switch cannot be read, the call is refused too. Queued jobs wait and continue after the restart, and every reminder checks its bill again first.
