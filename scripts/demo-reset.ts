/**
 * npm run demo:reset            put the stage story back into the ledger
 * npm run demo:reset -- --dry   show what would change
 *
 * Mock mode: resets the running server (POST /api/demo/reset).
 * Live: replaces only the rows this script made before (intent key "seed-..."), creates fresh
 * Razorpay test links for the open ones, and moves the inbox cursor so older mail is ignored.
 * Real invoices, payments and guest runs are never touched. With the embedded database (no
 * DATABASE_URL) stop the server first: it allows one process at a time.
 *
 * Story: Gupta 24,000 paid today, Sharma 6,000 due in 9 days, Sharma 18,500 late, Verma 32,000 late.
 */
import { and, eq, inArray, like } from "drizzle-orm";
import { flag, loadLocalEnv, table } from "./lib/env";

loadLocalEnv();

const DAY = 86_400_000;
const STORY = [
  { client: "cl_gupta", work: "Product catalogue shoot", inr: 24_000, issued: -14, due: 1, paid: true },
  { client: "cl_sharma", work: "GST invoice template", inr: 6_000, issued: -6, due: 9, paid: false },
  { client: "cl_sharma", work: "Diwali flyer design", inr: 18_500, issued: -28, due: -8, paid: false },
  { client: "cl_verma", work: "Instagram reels, 8 videos", inr: 32_000, issued: -25, due: -5, paid: false },
] as const;

async function main() {
  const { getEnv } = await import("../src/lib/env");
  const { formatINR, istDateKey } = await import("../src/lib/format");
  const env = getEnv();
  const dry = flag("dry");
  if (env.SWYTCH_MODE === "mock") {
    if (dry) return console.log("Mock mode: would ask the running server to reload the fixtures.");
    const auth = env.OWNER_PASSWORD ? { authorization: `Basic ${Buffer.from(`owner:${env.OWNER_PASSWORD}`).toString("base64")}` } : undefined;
    const res = await fetch(`${env.BAHI_PUBLIC_URL.replace(/\/$/, "")}/api/demo/reset`, { method: "POST", headers: auth });
    console.log(await res.text());
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  const { getDb } = await import("../src/lib/db/client");
  const { invoices, payments } = await import("../src/lib/db/schema");
  const { getClientDirectory } = await import("../src/lib/clients");
  const { getIntegrations } = await import("../src/lib/integrations");
  const { ensureLink } = await import("../src/lib/billing/links");
  const { markPaidByOwner, reserveInvoice, updateInvoice } = await import("../src/lib/store/invoices");
  const { writeInboxCursor } = await import("../src/lib/integrations/gmail/cursor");
  const db = await getDb();
  const io = getIntegrations();

  const old = await db.select({ id: invoices.id, link: invoices.providerId, paid: invoices.paidPaise }).from(invoices).where(and(eq(invoices.workspace, "owner"), like(invoices.intentKey, "seed-%")));
  console.log(`${old.length} seeded row(s) from an earlier reset${dry ? " would be replaced" : ""}.`);
  if (dry) return console.log(table([["client", "work", "amount", "status"], ...STORY.map((s) => [s.client, s.work, formatINR(s.inr), s.paid ? "paid" : "sent"])]));
  if (old.length) {
    for (const o of old) if (o.link && o.paid === 0) await io.razorpay.cancelLink(o.link);
    const ids = old.map((o) => o.id);
    await db.delete(payments).where(inArray(payments.invoiceId, ids));
    await db.delete(invoices).where(inArray(invoices.id, ids));
  }

  const now = Date.now();
  const day = (n: number) => istDateKey(new Date(now + n * DAY));
  const rows: string[][] = [["invoice", "client", "amount", "status", "link"]];
  for (const [i, s] of STORY.entries()) {
    const client = getClientDirectory().find((c) => c.id === s.client);
    if (!client) throw new Error(`client ${s.client} is missing`);
    const { row } = await reserveInvoice(db, { client, description: s.work, amountInr: s.inr, issuedOn: day(s.issued), dueOn: day(s.due), intentKey: `seed-${now.toString(36)}-${i}` });
    let link = "none (paid in cash)";
    if (s.paid) await markPaidByOwner(db, row.id);
    else {
      const r = await ensureLink(io.razorpay, { referenceId: row.referenceId, amountPaise: row.amountPaise, currency: "INR", description: s.work, clientId: client.id, clientName: client.name, clientEmail: client.email, acceptPartial: true });
      link = r.state === "ready" ? r.link.url : `no link: ${r.error.message}`;
      await updateInvoice(db, row.id, r.state === "ready" ? { providerId: r.link.id, payUrl: r.link.url, status: "sent" } : { status: "sent" });
    }
    rows.push([row.id, client.name, formatINR(s.inr), s.paid ? "paid" : "sent", link]);
  }
  writeInboxCursor(new Date(now - 60_000));
  console.log(table(rows));
  console.log("\nNext: npm run seed:inbox, then say: Inbox check karo aur jo kaam hai woh karo");
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
