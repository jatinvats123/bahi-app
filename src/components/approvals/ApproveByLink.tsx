"use client";

import { CheckIcon, XIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Stamp } from "@/components/ui/Stamp";
import { useT } from "@/lib/i18n/client";

export function ApproveByLink({ token, until }: { token: string; until: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"approved" | "denied" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function decide(decision: "approve" | "deny") {
    setBusy(true);
    const r = await post(`/api/approvals/link/${token}`, { decision });
    setBusy(false);
    if (r.ok) setDone(decision === "approve" ? "approved" : "denied");
    else setProblem(r.message);
  }
  if (done) {
    return (
      <div className="mt-7" role="status">
        <Stamp kind={done} size="lg" />
        <p className="mt-5 text-[15.5px] text-ink">{done === "approved" ? t("Approve hua. Bill aage bheja ja raha hai.") : t("Mana kiya gaya. Bahar kuch nahi gaya.")}</p>
        <Link href="/" className="mt-3 inline-block text-[14.5px] font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Bahi kholein")}</Link>
      </div>
    );
  }
  return (
    <div className="mt-7">
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" size="lg" disabled={busy || problem !== null} onClick={() => void decide("approve")}>
          <CheckIcon size={18} weight="bold" aria-hidden />
          {t("Approve karein")}
        </Button>
        <Button size="lg" disabled={busy || problem !== null} onClick={() => void decide("deny")}>
          <XIcon size={18} weight="bold" aria-hidden />
          {t("Mana karein")}
        </Button>
      </div>
      <p className="mt-3 text-[14px] text-ink-soft">{t("Ye link {time} tak chalega, sirf ek baar. Approval sirf isi bill ke liye hai.", { time: until })}</p>
      {problem ? <p role="alert" className="mt-3 text-[15px] font-semibold text-blocked-ink">{t(problem)}</p> : null}
    </div>
  );
}
