import "server-only";
import type { Db } from "./db/client";
import { istDateKey } from "./format";
import { summarizeHisaab, type Hisaab, type Invoice } from "./ledger";
import { listInvoices, type Workspace } from "./store/invoices";

/** "Aaj ka hisaab": to receive, overdue and received today, from the ledger. */

export interface BriefInvoice {
  invoiceId: string;
  client: string;
  amountInr: number;
  description: string;
  due: string;
  daysLate: number;
  lastReminder: string | null;
}

export interface Brief extends Hisaab {
  asOf: string;
  today: string;
  overdueInvoices: BriefInvoice[];
  mode: "live" | "mock";
}

function dayDiff(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T12:00:00Z`) - Date.parse(`${fromKey}T12:00:00Z`)) / 86_400_000);
}

export function toBriefInvoice(inv: Invoice, today: string): BriefInvoice {
  return {
    invoiceId: inv.id,
    client: inv.clientName,
    amountInr: inv.amountInr,
    description: inv.description,
    due: inv.dueOn,
    daysLate: Math.max(0, dayDiff(inv.dueOn, today)),
    lastReminder: inv.lastReminderOn,
  };
}

export function summarizeBrief(invoices: Invoice[], now: Date, mode: "live" | "mock"): Brief {
  const today = istDateKey(now);
  return {
    ...summarizeHisaab(invoices, now),
    asOf: now.toISOString(),
    today,
    overdueInvoices: invoices
      .filter((i) => i.status === "overdue")
      .map((i) => toBriefInvoice(i, today))
      .sort((a, b) => b.daysLate - a.daysLate),
    mode,
  };
}

export async function computeBrief(db: Db, opts: { now?: Date; mode: "live" | "mock"; workspace?: Workspace }): Promise<Brief> {
  const now = opts.now ?? new Date();
  return summarizeBrief(await listInvoices(db, { now, workspace: opts.workspace }), now, opts.mode);
}
