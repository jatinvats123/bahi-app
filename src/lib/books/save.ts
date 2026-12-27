import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { customers, invoices, payments } from "../db/schema";
import { tenantId } from "../tenant";
import type { ImportRow } from "./import";

/** Save checked rows for the current shop. Importing the same file twice adds nothing the second time. */
export async function saveImport(db: Db, rows: ImportRow[], opts: { remind: boolean }): Promise<{ customers: number; invoices: number; skipped: number }> {
  const workspace = tenantId();
  const id = (p: string) => `${p}${randomBytes(6).toString("hex")}`;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import:${workspace}`}))`);
    const known = new Map((await tx.select().from(customers).where(eq(customers.workspace, workspace))).map((c) => [c.name.toLowerCase(), c]));
    const out = { customers: 0, invoices: 0, skipped: 0 };
    for (const r of rows) {
      const key = r.name.toLowerCase();
      const had = known.get(key);
      if (!had) {
        const [c] = await tx.insert(customers).values({ id: id("cl_"), workspace, name: r.name, contact: r.contact, email: r.email, phone: r.phone, city: r.city }).returning();
        known.set(key, c!);
        out.customers++;
      } else {
        // Fill in what was missing; never replace an address the owner already has.
        const fill = { ...(!had.email && r.email ? { email: r.email } : {}), ...(!had.phone && r.phone ? { phone: r.phone } : {}), ...(!had.contact && r.contact ? { contact: r.contact } : {}), ...(!had.city && r.city ? { city: r.city } : {}) };
        if (Object.keys(fill).length) {
          await tx.update(customers).set(fill).where(and(eq(customers.id, had.id), eq(customers.workspace, workspace)));
          known.set(key, { ...had, ...fill });
        }
        if (!r.invoice) out.skipped++;
      }
      if (!r.invoice) continue;
      const i = r.invoice;
      const customer = known.get(key)!;
      const intentKey = `import-${createHash("sha256").update([customer.id, i.no ?? "", i.amountPaise, i.issuedOn, i.description].join("|")).digest("hex").slice(0, 16)}`;
      const [dup] = await tx.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.workspace, workspace), inArray(invoices.intentKey, [intentKey]))).limit(1);
      if (dup) {
        out.skipped++;
        continue;
      }
      const status = i.paidPaise >= i.amountPaise ? "paid" : i.paidPaise > 0 ? "part_paid" : "sent";
      const invoiceId = `INV-${randomBytes(4).toString("hex").toUpperCase()}`;
      await tx.insert(invoices).values({
        id: invoiceId,
        workspace,
        customerId: customer.id,
        description: i.no ? `${i.description} (${i.no})` : i.description,
        amountPaise: i.amountPaise,
        paidPaise: i.paidPaise,
        issuedOn: i.issuedOn,
        dueOn: i.dueOn,
        paidOn: status === "paid" ? i.dueOn : null,
        status,
        referenceId: `${intentKey}-${workspace.slice(-8)}`,
        intentKey,
        provider: "razorpay",
        // Old bills must not set off a wave of reminders the owner did not ask for.
        pauseReason: opts.remind || status === "paid" ? null : "owner",
      });
      if (i.paidPaise > 0) await tx.insert(payments).values({ id: id("import_"), invoiceId, provider: "razorpay", amountPaise: i.paidPaise, method: "import", source: "owner", paidAt: new Date(`${i.dueOn}T12:00:00+05:30`) });
      out.invoices++;
    }
    return out;
  });
}
