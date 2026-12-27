"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useT } from "@/lib/i18n/client";

export function RetryButton({ id }: { id: number }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" disabled={busy} onClick={() => { setBusy(true); void post(`/api/jobs/${id}`, { retry: true }).then((r) => { toast.show({ tone: r.ok ? undefined : "error", title: r.message }); setBusy(false); router.refresh(); }); }}>{t("Dobara koshish karo")}</Button>
  );
}
