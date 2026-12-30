import { z } from "zod";
import { istDateKey } from "../format";

/**
 * Rows of a CSV or Excel file -> customers and invoices, with a reason for every row that cannot be
 * used. Pure: the same code makes the preview and checks the rows again before they are saved.
 */

export const MAX_ROWS = 1_000;

const FIELDS = {
  name: ["customer", "customer name", "client", "client name", "party", "party name", "name", "ग्राहक", "नाम"],
  contact: ["contact", "contact person", "contact name", "person"],
  email: ["email", "email id", "e-mail", "mail", "email address", "ईमेल"],
  phone: ["phone", "mobile", "mobile no", "mobile number", "whatsapp", "whatsapp number", "phone no", "phone number", "contact number", "contact no", "फ़ोन", "मोबाइल"],
  city: ["city", "place", "town", "शहर"],
  invoiceNo: ["invoice", "invoice no", "invoice number", "invoice id", "bill no", "bill number", "voucher no", "vch no", "number"],
  description: ["description", "work", "item", "particulars", "details", "for", "narration"],
  amount: ["amount", "total", "invoice amount", "bill amount", "invoice total", "amount inr", "राशि"],
  paid: ["paid", "received", "amount paid", "amount received", "paid amount"],
  issued: ["date", "invoice date", "bill date", "issued", "issue date", "issued on"],
  due: ["due", "due date", "due on", "payment due"],
} as const;
type Field = keyof typeof FIELDS;

const plain = (s: string) => s.toLowerCase().replace(/[._:()₹#*]/g, " ").replace(/\b(rs|inr)\b/g, " ").replace(/\s+/g, " ").trim();
const byName = new Map(Object.entries(FIELDS).flatMap(([f, names]) => names.map((n) => [plain(n), f as Field])));

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const ImportRowSchema = z.object({
  /** Line in the file, for messages. */
  line: z.number().int(),
  name: z.string().trim().min(2).max(120),
  contact: z.string().trim().max(120).default(""),
  email: z.email().or(z.literal("")).default(""),
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/).nullable().default(null),
  city: z.string().trim().max(80).default(""),
  invoice: z
    .object({
      no: z.string().trim().max(60).nullable(),
      description: z.string().trim().min(1).max(200),
      amountPaise: z.number().int().positive().max(1_00_00_00_000),
      paidPaise: z.number().int().nonnegative(),
      issuedOn: Day,
      dueOn: Day,
    })
    .refine((i) => i.paidPaise <= i.amountPaise)
    .nullable()
    .default(null),
});
export type ImportRow = z.infer<typeof ImportRowSchema>;
export interface ImportPreview {
  kind: "customers" | "invoices";
  /** Column in the file -> what Bahi took it for. */
  columns: { header: string; field: Field | null }[];
  rows: ImportRow[];
  problems: { line: number; text: string }[];
}

/** "+91 98123-45678", "09812345678" or "9812345678" -> "+919812345678". Null when it is not a phone number. */
export function toPhone(raw: string): string | null {
  const s = raw.replace(/^'/, "").replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  const local = s.replace(/^(?:0091|91|0)(?=[6-9]\d{9}$)/, "");
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}

/** "₹1,25,000.50", "1250/-" -> paise. Null when it is not an amount. */
export function toPaise(raw: string): number | null {
  const s = raw.replace(/₹|rs\.?|inr|,|\s|\/-$/gi, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Indian order: 05/04/2026 is 5 April. Also 2026-04-05, 5-Apr-26 and Excel dates. */
export function toDay(raw: unknown): string | null {
  // Excel dates have no time zone; the reader gives midnight UTC.
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw.toISOString().slice(0, 10);
  const s = String(raw ?? "").trim();
  let y: number, m: number, d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(s))) [d, m, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]+(\d{4}|\d{2})$/i.exec(s))) [d, m, y] = [Number(hit[1]), MONTHS.indexOf(hit[2]!.toLowerCase()) + 1, Number(hit[3])];
  else return null;
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d && y > 2000 && y < 2100 ? t.toISOString().slice(0, 10) : null;
}

const text = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());

export function previewRows(table: readonly (readonly unknown[])[], now: Date = new Date()): ImportPreview | { error: string } {
  // Tally and bank exports often start with a title, so the header is the first line that has a name column.
  const at = table.slice(0, 15).findIndex((r) => r.some((c) => byName.get(plain(text(c))) === "name"));
  if (at < 0) return { error: "Customer ke naam wala column nahi mila. Pehli line mein column ke naam hone chahiye, jaise: Customer, Email, Phone, Amount, Due date." };
  const used = new Set<Field>();
  const columns = table[at]!.map((c) => {
    const field = byName.get(plain(text(c))) ?? null;
    if (!field || used.has(field)) return { header: text(c), field: null };
    used.add(field);
    return { header: text(c), field };
  });
  const kind = used.has("amount") ? "invoices" : "customers";
  const body = table.slice(at + 1);
  if (body.length > MAX_ROWS) return { error: `Ek baar mein ${MAX_ROWS} line tak. File ko hisson mein baantein.` };
  const today = istDateKey(now);
  const rows: ImportRow[] = [];
  const problems: ImportPreview["problems"] = [];

  body.forEach((cells, i) => {
    const line = at + 2 + i;
    if (cells.every((c) => !text(c))) return;
    const get = (f: Field) => cells[columns.findIndex((c) => c.field === f)];
    const say = (t: string) => void problems.push({ line, text: t });
    const name = text(get("name"));
    if (name.length < 2) return say("Customer ka naam khaali hai");
    const email = text(get("email")).toLowerCase();
    if (email && !z.email().safeParse(email).success) return say(`${name}: email "${email.slice(0, 60)}" sahi nahi hai`);
    const phoneSaid = text(get("phone"));
    const phone = phoneSaid ? toPhone(phoneSaid) : null;
    if (phoneSaid && !phone) return say(`${name}: phone "${phoneSaid.slice(0, 30)}" sahi nahi hai`);
    let invoice: ImportRow["invoice"] = null;
    if (kind === "invoices") {
      const amountPaise = toPaise(text(get("amount")));
      if (!amountPaise) return say(`${name}: amount "${text(get("amount")).slice(0, 30)}" samajh nahi aaya`);
      const paidPaise = text(get("paid")) ? toPaise(text(get("paid"))) : 0;
      if (paidPaise === null || paidPaise > amountPaise) return say(`${name}: mila hua amount sahi nahi hai`);
      const issuedSaid = get("issued");
      const issuedOn = text(issuedSaid) ? toDay(issuedSaid) : today;
      const dueSaid = get("due");
      const dueOn = text(dueSaid) ? toDay(dueSaid) : issuedOn;
      if (!issuedOn || !dueOn) return say(`${name}: tareekh samajh nahi aayi. 25/12/2026 jaisi likhein`);
      invoice = { no: text(get("invoiceNo")).slice(0, 60) || null, description: text(get("description")).slice(0, 200) || "Earlier bill", amountPaise, paidPaise, issuedOn, dueOn };
    }
    const row = ImportRowSchema.safeParse({ line, name, contact: text(get("contact")), email, phone, city: text(get("city")), invoice });
    if (row.success) rows.push(row.data);
    else say(`${name}: jaankari bahut lambi ya galat hai`);
  });
  if (!rows.length && !problems.length) return { error: "File mein koi line nahi mili." };
  return { kind, columns, rows, problems };
}
