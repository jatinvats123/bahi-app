"use client";

import { HandPalmIcon, PlayIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { post } from "./post";
import { useT } from "@/lib/i18n/client";

/** The emergency stop. One press stops; starting again is just as easy, because stopping must never feel risky. */
export function StopSwitch({ stopped, visitors = false, onDone }: { stopped: boolean; visitors?: boolean; onDone?: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  async function flip() {
    setBusy(true);
    const r = await post("/api/stop", { stopped: !stopped, visitors });
    setBusy(false);
    toast.show({ tone: r.ok ? undefined : "error", title: r.message });
    router.refresh();
    onDone?.();
  }
  return (
    <Button size="sm" variant={stopped ? "primary" : "secondary"} disabled={busy} onClick={() => void flip()} data-testid="stop-switch">
      {stopped ? <PlayIcon size={15} weight="bold" aria-hidden /> : <HandPalmIcon size={15} weight="bold" aria-hidden className="text-blocked-ink" />}
      {stopped ? t("Bahi phir chalu karein") : t("Sab rok do")}
    </Button>
  );
}
