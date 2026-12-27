"use client";

import { FileArrowUpIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { useToast } from "@/components/ui/Toast";
import type { ImportPreview } from "@/lib/books/import";
import { formatDateIST, formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

/** CSV or Excel -> preview -> save. Nothing is written before the person has seen the rows. */
export function ImportBox({ onDone }: { onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [remind, setRemind] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function read(f: File) {
    setBusy(true);
    setProblem(null);
    setPreview(null);
    const form = new FormData();
    form.set("file", f);
    const r = await post<ImportPreview>("/api/import", form);
    setBusy(false);
    setName(f.name);
    if (!r.ok) setProblem(r.message);
    else setPreview(r as unknown as ImportPreview);
  }
  async function save() {
    if (!preview) return;
    setBusy(true);
    const r = await post("/api/import", { rows: preview.rows, remind });
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    toast.show({ title: r.message });
    setPreview(null);
    onDone();
  }

  const bills = preview?.kind === "invoices";
  return (
    <div>
      <input ref={file} type="file" accept=".csv,.xlsx,text/csv" className="hidden" aria-label={t("CSV ya Excel file")} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
      <Button disabled={busy} onClick={() => file.current?.click()}>
        <FileArrowUpIcon size={18} weight="bold" aria-hidden />
        {busy && !preview ? t("Padh raha hoon") : t("CSV ya Excel chunein")}
      </Button>
      <p className="mt-2 text-[13px] text-ink-soft">{t("Columns: Customer, Email, Phone. Purane bill ke liye Amount, Invoice date, Due date aur Paid bhi.")}</p>
      {problem ? <p role="alert" className="mt-2 text-[13.5px] text-blocked-ink">{t(problem)}</p> : null}
      {preview ? (
        <section aria-label={t("Import ka preview")} className="mt-4 rounded-bahi border border-rule bg-paper-raised">
          <header className="flex flex-wrap items-center gap-2 border-b border-rule px-4 py-3">
            <p className="text-[14px] font-semibold break-all text-ink">{name}</p>
            <Chip tone="paid">{t("{n} line theek", { n: preview.rows.length })}</Chip>
            {preview.problems.length ? <Chip tone="pending">{t("{n} line chhodenge", { n: preview.problems.length })}</Chip> : null}
          </header>
          {preview.rows.length ? (
            <div className="max-h-[320px] overflow-auto" tabIndex={0} role="region" aria-label={t("Pehli 20 line")}>
              <table className="w-full text-left text-[13.5px]">
                <thead className="text-[12px] text-ink-soft">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-semibold">{t("Customer")}</th>
                    {bills ? <th scope="col" className="px-3 py-2 text-right font-semibold">{t("Amount")}</th> : null}
                    {bills ? <th scope="col" className="px-3 py-2 font-semibold">{t("Due")}</th> : <th scope="col" className="px-3 py-2 font-semibold">{t("Phone")}</th>}
                    <th scope="col" className="px-3 py-2 font-semibold max-sm:hidden">{t("Email")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 20).map((r) => (
                    <tr key={r.line} className="border-t border-rule/60">
                      <td className="px-4 py-2 text-ink">{r.name}</td>
                      {bills ? <td className="num px-3 py-2 text-right whitespace-nowrap text-ink">{formatINR((r.invoice?.amountPaise ?? 0) / 100)}</td> : null}
                      {bills ? <td className="num px-3 py-2 whitespace-nowrap">{r.invoice ? formatDateIST(`${r.invoice.dueOn}T12:00:00+05:30`, { year: true }) : ""}</td> : <td className="num px-3 py-2 whitespace-nowrap">{r.phone ?? ""}</td>}
                      <td className="px-3 py-2 break-all text-ink-soft max-sm:hidden">{r.email}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {preview.problems.length ? (
            <ul className="border-t border-rule px-4 py-3 text-[13px] text-pending-ink">
              {preview.problems.slice(0, 5).map((p) => <li key={p.line}>{t("Line {line}", { line: p.line })}: {p.text}</li>)}
              {preview.problems.length > 5 ? <li>{t("aur {n}", { n: preview.problems.length - 5 })}</li> : null}
            </ul>
          ) : null}
          <footer className="space-y-3 border-t border-rule px-4 py-3">
            {bills ? (
              <label className="flex items-start gap-2 text-[13.5px] text-ink">
                <input type="checkbox" className="mt-1 size-4" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
                {t("In purane bill par bhi reminder bhejein. Bina tick ke Bahi inhe chup rakhega.")}
              </label>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy || !preview.rows.length} onClick={() => void save()}>{t("{n} line jodein", { n: preview.rows.length })}</Button>
              <Button onClick={() => setPreview(null)}>{t("Rehne dein")}</Button>
            </div>
          </footer>
        </section>
      ) : null}
    </div>
  );
}
