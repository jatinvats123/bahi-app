"use client";

import { HandPalmIcon, PlayIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { post } from "./post";

/** The emergency stop. One press stops; starting again is just as easy, because stopping must never feel risky. */
export function StopSwitch({ stopped, workspace = "owner", onDone }: { stopped: boolean; workspace?: "owner" | "guest"; onDone?: () => void }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  async function flip() {
    setBusy(true);
    const r = await post("/api/stop", { stopped: !stopped, workspace });
    setBusy(false);
    toast.show({ tone: r.ok ? undefined : "error", title: r.message });
    router.refresh();
    onDone?.();
  }
  return (
    <Button size="sm" variant={stopped ? "primary" : "secondary"} disabled={busy} onClick={() => void flip()} data-testid="stop-switch">
      {stopped ? <PlayIcon size={15} weight="bold" aria-hidden /> : <HandPalmIcon size={15} weight="bold" aria-hidden className="text-blocked-ink" />}
      {stopped ? "Bahi phir chalu karein" : "Sab rok do"}
    </Button>
  );
}
