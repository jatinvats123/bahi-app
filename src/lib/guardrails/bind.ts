import "server-only";
import { APP_NAME } from "../brand";
import { and, eq } from "drizzle-orm";
import { approvals, invoices } from "../db/schema";
import { formatINR } from "../format";
import { tenantDb, tenantId } from "../tenant";
import { ApprovalRecordSchema } from "./approvals";
import { APPROVAL_STAMP_PREFIX } from "./policies";

/** Shown when an approval is used for anything but the bill the owner saw. */
export const EXACT_APPROVAL_ID = "bahi-approval-exact-bill";

/**
 * Swytchcode sees that a call carries an approval stamp, not what the owner agreed to. So right before
 * a stamped call leaves, the stamp is checked against the approval itself: approved, by this shop, for
 * this bill, customer and amount, and not used before. Null = fine. Anything unclear is a no.
 */
export async function approvalProblem(stamp: string | undefined, call: { referenceId: string; clientId?: string; amountInr: number }): Promise<string | null> {
  if (!stamp) return null;
  const id = stamp.startsWith(APPROVAL_STAMP_PREFIX) ? /^[0-9a-z]{8,}/.exec(stamp.slice(APPROVAL_STAMP_PREFIX.length))?.[0] : undefined;
  if (!id) return `This is not an approval ${APP_NAME} made.`;
  const db = tenantDb();
  const [row] = await db.select({ record: approvals.record }).from(approvals).where(and(eq(approvals.id, `apr_${id}`), eq(approvals.workspace, tenantId())));
  const a = row ? ApprovalRecordSchema.safeParse(row.record).data : undefined;
  if (!a || a.status !== "approved" || !a.invoiceId) return "There is no approval by the owner behind this call.";
  const [bill] = await db.select().from(invoices).where(and(eq(invoices.id, a.invoiceId), eq(invoices.workspace, tenantId())));
  if (!bill || bill.referenceId !== call.referenceId || (call.clientId && bill.customerId !== call.clientId)) return "The owner approved another bill, not this one.";
  if (Math.round(a.amountInr * 100) !== Math.round(call.amountInr * 100)) return `The owner approved ${formatINR(a.amountInr)}, not ${formatINR(call.amountInr)}.`;
  if (bill.providerId) return "This approval was already used.";
  return null;
}
