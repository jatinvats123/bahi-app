"use client";

import { useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useT } from "@/lib/i18n/client";
import { toPhone } from "@/lib/books/import";

export function AddCustomer({ onDone }: { onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const [v, setV] = useState({ name: "", email: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const badPhone = v.phone.trim() !== "" && !toPhone(v.phone);
  const badEmail = v.email.trim() !== "" && !/^\S+@\S+\.\S+$/.test(v.email.trim());
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void post("/api/customers", { name: v.name, email: v.email.trim(), phone: v.phone }).then((r) => {
          setBusy(false);
          toast.show({ tone: r.ok ? undefined : "error", title: r.message });
          if (!r.ok) return;
          setV({ name: "", email: "", phone: "" });
          onDone();
        });
      }}
    >
      <Field className="sm:col-span-2" label={t("Customer ka naam")} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} autoComplete="off" />
      <Field label={t("Email")} type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} autoComplete="off" error={badEmail ? t("Email sahi nahi hai.") : null} />
      <Field label={t("WhatsApp number")} type="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} autoComplete="off" error={badPhone ? t("10 ank ka number likhein.") : null} />
      <div className="sm:col-span-2">
        <Button type="submit" variant="primary" disabled={busy || v.name.trim().length < 2 || badPhone || badEmail}>{t("Customer jodein")}</Button>
      </div>
    </form>
  );
}
