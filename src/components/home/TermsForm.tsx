"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { field } from "./DecisionCard";
import { post } from "./post";
import { useT } from "@/lib/i18n/client";

/** When the work was accepted and whether a date was agreed: the interest deadline depends on both. */
export function TermsForm({ invoiceId, acceptedOn, agreedOn, dueOn }: { invoiceId: string; acceptedOn: string | null; agreedOn: string | null; dueOn: string }) {
  const t = useT();
  const [accepted, setAccepted] = useState(acceptedOn ?? "");
  const [agreed, setAgreed] = useState(agreedOn !== null);
  const [on, setOn] = useState(agreedOn ?? dueOn);
  const toast = useToast();
  const router = useRouter();
  return (
    <div className="space-y-3 px-4 py-4">
      <label className="block text-[13px] font-semibold text-ink-soft">
        {t("Customer ne kaam ya maal kab accept kiya?")}
        <input type="date" className={`${field} num mt-1`} value={accepted} onChange={(e) => setAccepted(e.target.value)} />
      </label>
      <label className="flex items-start gap-2 text-[13.5px] text-ink">
        <input type="checkbox" className="mt-1" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        {t("Payment ki tareekh likhit mein tay thi")}
      </label>
      {agreed ? <input aria-label={t("Tay ki hui tareekh")} type="date" className={`${field} num`} value={on} onChange={(e) => setOn(e.target.value)} /> : null}
      <Button size="sm" disabled={!accepted || (agreed && !on)} onClick={() => void post("/api/collections", { do: "terms", invoiceId, acceptedOn: accepted, agreedOn: agreed ? on : null }).then((r) => {
        toast.show({ tone: r.ok ? undefined : "error", title: r.message });
        router.refresh();
      })}>{t("Save karein")}</Button>
    </div>
  );
}
