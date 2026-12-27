"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { formatINR } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import { LIMITS, withinLimits } from "@/lib/limits";

/** The shop's own limits. Lower is always allowed; the maximums are fixed for every shop. */
export function LimitsForm({ approvalInr, refundInr, canChange }: { approvalInr: number; refundInr: number; canChange: boolean }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [v, setV] = useState({ approvalInr: String(approvalInr), refundInr: String(refundInr) });
  const [busy, setBusy] = useState(false);
  const range = (k: keyof typeof LIMITS) => t("{min} se {max} tak.", { min: formatINR(LIMITS[k].min), max: formatINR(LIMITS[k].max) });
  const ok = (k: keyof typeof LIMITS) => /^\d+$/.test(v[k]) && withinLimits(k, Number(v[k]));
  const input = (k: keyof typeof LIMITS, label: string) => (
    <Field label={label} inputMode="numeric" disabled={!canChange} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d]/g, "") })} hint={range(k)} error={ok(k) ? null : t("Is seema mein likhein: {range}", { range: range(k) })} />
  );
  return (
    <form
      className="space-y-5 px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void post("/api/limits", { approvalInr: Number(v.approvalInr), refundInr: Number(v.refundInr) }).then((r) => {
          setBusy(false);
          toast.show({ tone: r.ok ? undefined : "error", title: r.message });
          if (r.ok) router.refresh();
        });
      }}
    >
      {input("approvalInr", t("Isse upar ka link meri approval se (₹)"))}
      {input("refundInr", t("Isse upar ka refund band (₹)"))}
      {canChange ? <Button type="submit" variant="primary" disabled={busy || !ok("approvalInr") || !ok("refundInr")}>{busy ? t("Ruko") : t("Seema badlein")}</Button> : <p className="text-[13px] text-ink-soft">{t("Seema sirf owner badal sakte hain.")}</p>}
    </form>
  );
}
