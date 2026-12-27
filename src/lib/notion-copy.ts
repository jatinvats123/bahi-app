import "server-only";
import { getEnv } from "./env";
import { NOTION_STATUS_FROM_APP, type CallCtx, type Integrations } from "./integrations/types";
import type { Invoice } from "./ledger";
import { FIRST_SHOP, tenantId } from "./tenant";

/** Notion is an optional copy of the first shop's ledger. Off unless a Notion ledger is configured (always on in mock mode). */
export function notionCopyOn(io: Pick<Integrations, "mode">): boolean {
  if (tenantId() !== FIRST_SHOP) return false;
  const env = getEnv();
  return io.mode === "mock" || Boolean(env.NOTION_LEDGER_DATABASE_ID || env.NOTION_LEDGER_DATA_SOURCE_ID);
}

/** Write one invoice to the Notion copy. A failure is reported, never allowed to undo the real books. */
export async function copyToNotion(io: Integrations, inv: Invoice, ctx?: CallCtx): Promise<string | null> {
  if (!notionCopyOn(io)) return null;
  const r = await io.notion.upsertLedgerRow(
    {
      client: inv.clientName,
      clientEmail: inv.clientEmail,
      amountInr: inv.amountInr,
      description: inv.description,
      invoiceId: inv.id,
      invoiceUrl: inv.payUrl ?? null,
      status: NOTION_STATUS_FROM_APP[inv.status],
      issued: inv.issuedOn,
      due: inv.dueOn,
      lastReminder: inv.lastReminderOn,
      paidOn: inv.paidOn,
      intentKey: null,
    },
    ctx,
  );
  return r.ok ? null : `Notion copy failed: ${r.error.message}`;
}
