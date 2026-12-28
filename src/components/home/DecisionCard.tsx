"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { formatDateIST, formatINR } from "@/lib/format";
import type { HomeData } from "@/lib/collect/home";
import { post } from "./post";
import { useT } from "@/lib/i18n/client";

type Decision = HomeData["decisions"][number];
type ClientName = { id: string; name: string };

export const LABELS = [
  ["promise", "Payment ka wada"],
  ["paid_claim", "Kehte hain bhej diya"],
  ["needs_time", "Samay chahiye"],
  ["dispute", "Bill par vivaad"],
  ["angry", "Naraz"],
  ["other", "Kuch aur"],
] as const;

export const field = "h-9 w-full rounded-bahi border border-rule bg-paper-raised px-2.5 text-sm text-ink focus-visible:border-ink-faint";
const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

const BUTTONS: Partial<Record<Decision["kind"], [yes: string, no: string | null]>> = {
  confirm_payment: ["Haan, mil gaya", "Nahi mila"],
  part_plan: ["Ye plan bhejo", "Nahi"],
  send_final: ["Bhejo", "Mat bhejo"],
  send_notice: ["Notice bhejo", "Mat bhejo"],
  dispute: ["Suljh gaya, reminder chalu karo", null],
  angry: ["Baat ho gayi, reminder chalu karo", null],
  failed_job: ["Dobara koshish karo", "Chhod do"],
  mismatch: ["Dekh liya", null],
};

interface DraftPayload {
  clientSaid: string;
  clientId: string | null;
  amountInr: number | null;
  description: string;
  dueOn: string;
  uncertain: string[];
  heard: string | null;
  warning?: string | null;
}

/** A photo or voice note as a draft. The button says exactly what will be sent. */
function DraftForm({ d, clients, busy, send }: { d: DraftPayload; clients: ClientName[]; busy: boolean; send: (a: unknown) => void }) {
  const t = useT();
  const [v, setV] = useState({ clientId: d.clientId ?? "", amount: d.amountInr ? String(d.amountInr) : "", description: d.description, dueOn: d.dueOn });
  const [touched, setTouched] = useState<string[]>([]);
  const set = (key: keyof typeof v, name: string, value: string) => {
    setV({ ...v, [key]: value });
    setTouched([...touched, name]);
  };
  const client = clients.find((c) => c.id === v.clientId);
  const amount = Number(v.amount);
  const ready = client && Number.isInteger(amount) && amount > 0 && v.description.trim().length > 1 && v.dueOn;
  const label = (name: string, text: string) => (
    <span className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-soft">
      {text}
      {d.uncertain.includes(name) && !touched.includes(name) ? <Chip tone="pending">{t("Pakka karein")}</Chip> : null}
    </span>
  );
  return (
    <div className="mt-3">
      {d.warning ? <p role="alert" className="mb-2 text-[13.5px] font-semibold text-blocked-ink">{t(d.warning)}</p> : null}
      {d.heard ? <p className="mb-2 text-[13px] text-ink-soft">{t("Suna:")} &quot;{d.heard}&quot;</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          {label("client", t("Client"))}
          <select className={field} value={v.clientId} onChange={(e) => set("clientId", "client", e.target.value)}>
            <option value="">{d.clientSaid ? t("\"{clientSaid}\" list mein nahi", { clientSaid: d.clientSaid }) : t("Client chunein")}</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          {label("amount", t("Amount (₹)"))}
          <input className={`${field} num`} inputMode="numeric" value={v.amount} onChange={(e) => set("amount", "amount", e.target.value.replace(/\D/g, ""))} />
        </label>
        <label className="block">
          {label("description", t("Kaam"))}
          <input className={field} maxLength={200} value={v.description} onChange={(e) => set("description", "description", e.target.value)} />
        </label>
        <label className="block">
          {label("due", t("Due date"))}
          <input className={`${field} num`} type="date" value={v.dueOn} onChange={(e) => set("dueOn", "due", e.target.value)} />
        </label>
      </div>
      <p className="mt-3 font-serif text-[15.5px] text-ink" aria-live="polite">
        {ready ? t("{name}, {v2}, due {v3}. Bhej doon?", { name: client.name, v2: formatINR(amount), v3: day(v.dueOn) }) : t("Client, amount aur due date poore karein.")}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" disabled={busy || !ready} onClick={() => send({ answer: "yes", draft: { clientId: v.clientId, amountInr: amount, description: v.description, dueOn: v.dueOn } })}>{t("Haan, bhejo")}</Button>
        <Button size="sm" disabled={busy} onClick={() => send({ answer: "no" })}>{t("Hata do")}</Button>
      </div>
    </div>
  );
}

export function LabelForm({ busy, send, initial = "" }: { busy: boolean; send: (a: { label: string; date?: string }) => void; initial?: string }) {
  const t = useT();
  const [label, setLabel] = useState(initial);
  const [date, setDate] = useState("");
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <label className="block min-w-[180px] flex-1">
        <span className="mb-1 block text-[12.5px] font-semibold text-ink-soft">{t("Matlab kya tha?")}</span>
        <select className={field} value={label} onChange={(e) => setLabel(e.target.value)}>
          <option value="">{t("Chunein")}</option>
          {LABELS.map(([id, name]) => (
            <option key={id} value={id}>{t(name)}</option>
          ))}
        </select>
      </label>
      {label === "promise" ? (
        <label className="block">
          <span className="mb-1 block text-[12.5px] font-semibold text-ink-soft">{t("Kis din?")}</span>
          <input type="date" className={`${field} num`} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      ) : null}
      <Button size="sm" variant="primary" className="h-9" disabled={busy || !label || (label === "promise" && !date)} onClick={() => send({ label, ...(label === "promise" ? { date } : {}) })}>{t("Theek hai")}</Button>
    </div>
  );
}

/** Staff read every question but may only explain an unclear reply. */
export function DecisionCard({ d, clients, onDone, role }: { role: "owner" | "staff"; d: Decision; clients: ClientName[]; onDone: (message: string, ok: boolean) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  async function send(answer: unknown) {
    setBusy(true);
    const r = await post(`/api/decisions/${d.id}`, answer);
    setBusy(false);
    onDone(r.message, r.ok);
  }
  const p = d.payload as { guess?: string; amountPaise?: number; connect?: boolean };
  const [yes, no] = BUTTONS[d.kind] ?? ["Haan", "Nahi"];
  return (
    <li className="border-b border-rule/70 px-4 py-3.5 last:border-b-0" data-decision={d.kind}>
      <p className="font-serif text-[16.5px] leading-snug text-ink">{t(d.title)}</p>
      <p className="mt-1 text-[13.5px] text-ink-soft">{t(d.detail)}</p>
      {role !== "owner" && d.kind !== "unclear_reply" ? null : d.kind === "broken_promises" ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void send({ choice: "plan" })}>{t("Hisson ka plan bhejo")}</Button>
          <Button size="sm" disabled={busy} onClick={() => void send({ choice: "firm" })}>{t("Agla reminder bhejo")}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void send({ answer: "no" })}>{t("Pehle jaisa chalne do")}</Button>
        </div>
      ) : d.kind === "draft_invoice" ? (
        <DraftForm d={d.payload as DraftPayload} clients={clients} busy={busy} send={(a) => void send(a)} />
      ) : d.kind === "unclear_reply" ? (
        <LabelForm busy={busy} send={(a) => void send(a)} initial={p.guess === "other" ? "" : p.guess} />
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void send({ answer: "yes" })}>
            {d.kind === "confirm_payment" && p.amountPaise ? t("Haan, {v1} mila", { v1: formatINR(p.amountPaise / 100) }) : t(yes)}
          </Button>
          {no ? <Button size="sm" disabled={busy} onClick={() => void send({ answer: "no" })}>{t(no)}</Button> : null}
          {p.connect ? <a href="/settings#connections" className="text-[13px] font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Account connect karein")}</a> : null}
          {d.kind === "send_notice" && d.invoiceId ? (
            <a href={`/notice/${d.invoiceId}`} className="text-[13px] font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Notice padhein")}</a>
          ) : null}
        </div>
      )}
    </li>
  );
}
