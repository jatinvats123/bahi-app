# Live setup

Mock mode needs none of this: `copy .env.example .env.local` (or nothing at all) and `npm run dev`.
Live mode sends every action through Swytchcode to real sandbox accounts. Do the steps below once,
in PowerShell, in the repo folder. About 20 minutes.

## 0. Swytchcode CLI

```powershell
npm install -g swytchcode@latest
swy --version        # must be 2.28 or newer: older ones reject the policies and stop every call
swy login            # browser sign-in; check with: swy whoami
```

**Windows with Smart App Control on:** Windows refuses to start the unsigned `swytchcode.exe` 2.28 ("An Application
Control policy has blocked this file"). Run Bahi in Docker instead (section 0b); mock mode still works without it.

## 0a. Razorpay (test mode)

1. https://dashboard.razorpay.com, switch to **Test mode**, then **Account & Settings > API keys > Generate test key**.
   The key id starts with `rzp_test_`. Bahi refuses any other.
2. `swy auth connect razorpay --library payment_links --tenant owner`: user name = key id, password = key secret. Docker does this for you.
3. **Account & Settings > Webhooks > Add**: URL `https://<your host>/api/webhooks/razorpay`, a secret of your own (same
   value in `RAZORPAY_WEBHOOK_SECRET`), events `payment_link.paid`, `payment_link.partially_paid`, `payment_link.cancelled`.
   On a laptop the URL needs a tunnel, because Razorpay must be able to reach it. Use zrok, which Razorpay's docs recommend:
   Razorpay blocks many tunnel services, and with a `trycloudflare.com` address no webhook arrived. With `ZROK_TOKEN` set:

   ```powershell
   docker run -d --name bahi-public --restart unless-stopped --user root -e HOME=/zrok -v bahi-zrok:/zrok --network bahi_default -e ZROK_TOKEN --entrypoint sh openziti/zrok2:2.0.12 -c '[ -d /zrok/.zrok2 ] || zrok2 enable --headless $ZROK_TOKEN; exec zrok2 share public --headless -n public:YOURNAME http://bahi:3000'
   docker exec bahi-public zrok2 create name YOURNAME   # once: keeps https://YOURNAME.shares.zrok.io after a restart
   docker logs bahi-public                              # prints the address
   ```

   Set `BAHI_PUBLIC_URL` to that address. On the free plan zrok first shows visitors its own page with a "Visit Share" button.
   A test account makes 30 links in all and every `/live` run uses one, so keep `GUEST_RUNS_PER_DAY` low.

The four calls (create, find, fetch, cancel a link, and refund) are a hand-written Swytchcode provider in
`.swytchcode/integrations/Razorpay/payment_links`. Razorpay has one address for test and live; the key decides.

## 0a1. Telegram (free, optional)

1. In Telegram open @BotFather, send `/newbot`, choose a name and a username ending in `bot`. Put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Restart (`docker compose up -d`). The start script gives the token to Swytchcode, and Bahi tells Telegram its address (`BAHI_PUBLIC_URL` must be https).
3. Settings > Telegram: make a one-time link for yourself and open it on your phone, then one for each customer. A chat without a link gets nothing.

Telegram puts the token in the web address, and Swytchcode writes addresses to its audit log. So Swytchcode sends the token as a
header, which it hides, to a relay inside Bahi that listens on 127.0.0.1:8788 only (`src/lib/integrations/telegram/relay.ts`).

## 0a2. WhatsApp (Twilio, optional)

New Twilio trial accounts only send Twilio's own templates and no longer have the WhatsApp sandbox (checked 28 Dec 2026), so this needs an upgraded account.


1. Twilio console: copy the Account SID and Auth Token. For testing, open Messaging > Try it out > WhatsApp sandbox and join it from each phone.
2. Fill `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` and `OWNER_WHATSAPP`. Docker connects Swytchcode for you; otherwise run `swy auth connect twilio --library whatsapp --tenant owner` (user name = SID, password = token).
3. "When a message comes in": POST to `<BAHI_PUBLIC_URL>/api/webhooks/twilio`. The address must match `BAHI_PUBLIC_URL` exactly.
4. Add `"phone": "+91..."` to clients in `data/clients.local.json`, then `npm run policies:sync`.
5. Outside WhatsApp's 24-hour window an approved template is needed (`TWILIO_REMINDER_TEMPLATE_SID`). Without one, those reminders go by email.
6. Approvals on WhatsApp: send Bahi any message from your own number once a day, or set `TWILIO_APPROVAL_TEMPLATE_SID`. The link in the message lasts as long as the approval (`APPROVAL_TIMEOUT_SEC`, 300 seconds by default; 1800 suits a phone better).

## 0b. Docker (always-on server, or Windows with Smart App Control)

```powershell
copy .env.example .env      # fill in the Docker, Razorpay and model sections
docker compose up -d --build
```

## 0c. Accounts and shops

Everyone signs up at `/login` and gets their own shop. Every Swytchcode call names the shop (`--tenant`), so it uses that shop's own
accounts and never yours.

- **Your books from before accounts** belong to the first shop. Sign up, then take it over once:

  ```powershell
  docker compose exec bahi npm run shop -- claim you@example.com
  ```

- **Accounts connected before this version** (without `--tenant`) are not used any more. Connect Razorpay, Gmail and Slack in Settings.
  Docker connects the Razorpay key from `.env` for the first shop and the visitor demo.
- **Someone forgot their password** (Bahi sends no emails itself): `npm run shop -- password them@example.com` prints a new one.
- **How many shops may connect accounts** depends on your Swytchcode plan: 10 on Free, 1,000 on Pro. Set `SWYTCHCODE_PLAN`.
- **Payments marked by themselves:** each shop's Settings page shows its own webhook address and secret for Razorpay.
- **Without `DATABASE_URL`** the embedded database allows one process, so stop Bahi before `npm run shop`.

Postgres and `/data` (Swytchcode credentials, sign-in, run history) are volumes, so they survive restarts. Put HTTPS in
front before making it public. OAuth providers (Gmail, Slack, Notion): `docker compose exec bahi swy auth connect gmail --json`
prints the link to open; it is easier in Settings.

For the visitor demo set `LIVE_GUEST=1`. Visitors land on `/live`; every other page needs a sign-in.

The repo already contains `.swytchcode/` (enabled tools, integration bundles, manifest). If the bundles are
missing (fresh clone without them), run `swy bootstrap`.

## 1. Make the Swytchcode project safe for live calls

```powershell
npm run swytch:configure              # shows what it will change
npm run swytch:configure -- --apply   # writes it
```

It pins **both** PayPal endpoints to `https://api-m.sandbox.paypal.com` (Bahi also refuses any PayPal call that is not the
sandbox), and turns on PayPal idempotency and token refresh for the OAuth providers. It never changes the project mode:
Gmail, Slack and Notion have no sandbox endpoint, so the project runs in `production` mode and safety comes from the PayPal
pin and the Razorpay test key. Re-run it after `swy get`, `swy sync` or `swy bootstrap`.

## 2. PayPal sandbox (only for clients who pay in a foreign currency)

1. Open https://developer.paypal.com/dashboard/ and log in. Switch the toggle at the top to **Sandbox**.
2. **Testing Tools > Sandbox Accounts**: note the **Business** account email (this is the merchant, put it in
   `PAYPAL_MERCHANT_EMAIL`). Create three **Personal** accounts (Create account > Personal > India) for
   Sharma Traders, Verma Sweets and Gupta Electronics, or reuse the default personal account for all three.
3. **Apps & Credentials > Sandbox > Create App** (type Merchant, linked to that business account). Copy the
   **Client ID** and **Secret**.
4. Connect the credentials. On a paid Swytchcode plan: `swy auth connect PayPal` > **Create a new connection** > paste
   them. On the free Developer plan that option opens the upgrade page, so use the env route instead: put
   `PAYPAL_CLIENT_ID=` and `PAYPAL_CLIENT_SECRET=` in `.env.local`, then run `npm run paypal:token`. It writes
   `PAYPAL_API_KEY` (a sandbox access token Swytchcode reads from the environment) and checks it with one
   Swytchcode read. The token lasts about 9 hours: re-run it before a demo.

## 3. Gmail

Connect it in Settings (or `swy auth connect gmail --tenant owner`), then sign in with the Google account whose inbox Bahi should read (put that address
in `BUSINESS_EMAIL`) and allow the requested Gmail access. Alerts about stopped attempts, also those on the public `/attack` page, go to this
address. After changing it run `npm run policies:sync`: the email policy only lets Bahi write to customers and to this address.

Client contact emails can be plus-aliases of that inbox, e.g. `you+sharma@gmail.com`, so reminders land in your
own mailbox.

## 4. Slack

1. In your Slack workspace create channels `#bahi-ops` and `#approvals` (optional: `#bahi-alerts`, then set
   `SLACK_ALERTS_CHANNEL=bahi-alerts`).
2. Connect it in Settings (or `swy auth connect slack --tenant owner`), pick that workspace, allow.
3. Public channels are joined automatically on the first post. For a private channel, invite the app:
   `/invite @<app name>` in the channel.

(Human approval messages from Swytchcode policies are configured separately, per Swytchcode workspace, at
https://app.swytchcode.com > Settings > Workspaces > HITL Notifications. That is phase 4.)

## 5. Notion (optional copy of the ledger)

1. Create a page named **Bahi** in your workspace.
2. Inside it type `/database`, choose **Database - Inline**, and name it exactly **Bahi Ledger**. Leave it
   empty. (Swytchcode's Notion tools can edit a database schema but cannot create a database, so this one
   click is manual.)
3. `swy auth connect notion --tenant owner` and, on the page picker, share the **Bahi** page.
4. `npm run setup:notion` finds the database, sets the exact schema (Client, Client Email, Amount INR,
   Description, Invoice ID, Invoice URL, Status, Issued, Due, Last reminder, Intent key) and prints
   `NOTION_LEDGER_DATABASE_ID` and `NOTION_LEDGER_DATA_SOURCE_ID` for `.env.local`. Safe to re-run.

## 7. `.env.local` and client emails

```ini
SWYTCH_MODE=live
BUSINESS_EMAIL=you@gmail.com
PAYPAL_MERCHANT_EMAIL=sb-xxxx@business.example.com
DATABASE_URL=                        # blank = embedded Postgres in data/pg
RAZORPAY_WEBHOOK_SECRET=...
NOTION_LEDGER_DATABASE_ID=...        # from npm run setup:notion
NOTION_LEDGER_DATA_SOURCE_ID=...     # from npm run setup:notion
```

`data/clients.local.json` (gitignored) sets the real demo addresses per client:

```json
[
  { "id": "cl_sharma", "email": "you+sharma@gmail.com", "paypalEmail": "sb-sharma@personal.example.com" },
  { "id": "cl_verma", "email": "you+verma@gmail.com", "paypalEmail": "sb-verma@personal.example.com" },
  { "id": "cl_gupta", "email": "you+gupta@gmail.com", "paypalEmail": "sb-gupta@personal.example.com" }
]
```

## 8. Check

```powershell
swy auth status                      # the ones you use are connected
npm run smoke:swytch                 # all green, posts "Bahi smoke test ok" to #bahi-ops
npm run smoke:swytch -- --write      # also creates one PayPal draft invoice and deletes it
npm run seed:inbox                   # optional: puts the S3 demo emails in the inbox
npm run dev                          # Settings page shows the same checks live
```

## 9. Agent brain (phase 3)

1. Model keys in `.env.local`: `GEMINI_API_KEY` (https://aistudio.google.com/apikey) and `GROQ_API_KEY` (https://console.groq.com/keys).
   Free tiers are small: Gemini allows 20 requests per day per model per project, Groq about 8k tokens per minute per model.
   One inbox run uses about 6 LLM calls. For the demo day, do one of these:
   - enable billing on the Google AI Studio project (Tier 1 limits are far higher; Flash costs cents), or
   - create a second Google Cloud project, make a key there and put it in `GEMINI_API_KEY_BACKUP`.
2. The ledger gained a `Paid on` date column (it powers "Aaj aaya"). Re-run `npm run setup:notion` once; it adds the column without touching rows.
3. Mock check (no accounts needed): `npm run eval:agent` runs S1, S3, S4, S6 twice each and prints a pass/fail table.
4. Fallback check: `$env:GEMINI_API_KEY="invalid"; npm run eval:agent -- --only S1 --runs 1 --verbose` shows
   "Gemini ki key kaam nahi kar rahi, backup model (Groq ...)" in the timeline. Close the terminal afterwards (or `Remove-Item Env:GEMINI_API_KEY`).

## 10. Live scenarios

```powershell
# SWYTCH_MODE=live in .env.local, providers connected
npm run demo:reset              # the stage story, with real test links
npm run seed:inbox -- --dry     # preview
npm run seed:inbox              # inserts 3 emails
npm run scenario -- S1          # runs S1 live and verifies the ledger row and the Razorpay link
npm run dev                     # then say S1, S3, S4, S6 from the Command page
```

If Gmail insert is not permitted for the connected account, `seed:inbox` prints the three emails; send them from your
personal Gmail to `BUSINESS_EMAIL` (or run `npm run seed:inbox -- --print`).
