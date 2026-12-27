import type { Client, Invoice } from "../ledger";
import { INVOICE_STATUS_LABEL } from "../ledger";

/** Books -> CSV and a Tally import file. Pure. */

/** Quoted, and a cell that a spreadsheet would run as a formula is made plain text. */
function cell(v: string | number): string {
  const s = String(v);
  const safe = typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const csv = (rows: (string | number)[][]) => `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;

export function customersCsv(list: readonly Client[]): string {
  return csv([["Customer", "Contact", "Email", "Phone", "City"], ...list.map((c) => [c.name, c.contact, c.email, c.phone ?? "", c.city])]);
}

export function invoicesCsv(list: readonly Invoice[]): string {
  return csv([["Invoice no", "Customer", "Email", "Description", "Amount", "Paid", "Invoice date", "Due date", "Paid on", "Status"], ...list.map((i) => [i.id, i.clientName, i.clientEmail, i.description, i.amountInr, i.paidInr, i.issuedOn, i.dueOn, i.paidOn ?? "", INVOICE_STATUS_LABEL[i.status]])]);
}

// Control characters are not allowed in XML at all.
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tallyDay = (d: string) => d.replaceAll("-", "");

/**
 * Tally's XML import format (Gateway of Tally > Import): a ledger per customer under Sundry
 * Debtors, a Sales voucher per bill and a Receipt voucher for money received. In Tally a debit is
 * negative with ISDEEMEDPOSITIVE Yes. GST is not split out, because Bahi does not know the rates.
 */
export function tallyXml(shop: string, list: readonly Invoice[]): string {
  const bills = list.filter((i) => i.status !== "draft" && i.status !== "cancelled" && i.status !== "awaiting_approval");
  const ledger = (name: string, parent: string) => `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xml(name)}" ACTION="Create"><NAME.LIST><NAME>${xml(name)}</NAME></NAME.LIST><PARENT>${parent}</PARENT></LEDGER></TALLYMESSAGE>`;
  const entry = (name: string, debit: boolean, amount: number, bill = "") => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${debit ? "-" : ""}${amount.toFixed(2)}</AMOUNT>${bill}</ALLLEDGERENTRIES.LIST>`;
  const against = (id: string, type: "New Ref" | "Agst Ref", debit: boolean, amount: number) => `<BILLALLOCATIONS.LIST><NAME>${xml(id)}</NAME><BILLTYPE>${type}</BILLTYPE><AMOUNT>${debit ? "-" : ""}${amount.toFixed(2)}</AMOUNT></BILLALLOCATIONS.LIST>`;
  const voucher = (type: "Sales" | "Receipt", no: string, day: string, party: string, note: string, entries: string) =>
    `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${type}" ACTION="Create"><DATE>${tallyDay(day)}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(no)}</VOUCHERNUMBER><PARTYLEDGERNAME>${xml(party)}</PARTYLEDGERNAME><NARRATION>${xml(note)}</NARRATION>${entries}</VOUCHER></TALLYMESSAGE>`;
  const parts = [
    ledger("Sales", "Sales Accounts"),
    ledger("Bahi Receipts", "Bank Accounts"),
    ...[...new Set(bills.map((b) => b.clientName))].map((n) => ledger(n, "Sundry Debtors")),
    ...bills.flatMap((b) => [
      voucher("Sales", b.id, b.issuedOn, b.clientName, b.description, entry(b.clientName, true, b.amountInr, against(b.id, "New Ref", true, b.amountInr)) + entry("Sales", false, b.amountInr)),
      ...(b.paidInr > 0 ? [voucher("Receipt", `${b.id}-R`, b.paidOn ?? b.dueOn, b.clientName, `Payment for ${b.id}`, entry(b.clientName, false, b.paidInr, against(b.id, "Agst Ref", false, b.paidInr)) + entry("Bahi Receipts", true, b.paidInr))] : []),
    ]),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME></REQUESTDESC><REQUESTDATA>\n${parts.join("\n")}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n<!-- ${xml(shop).replaceAll("--", "- -")}, from Bahi -->\n`;
}
