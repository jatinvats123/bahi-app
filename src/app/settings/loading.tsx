"use client";

import { useT } from "@/lib/i18n/client";
import { LedgerSkeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  const t = useT();
  return (
    <div className="pt-24">
      <LedgerSkeleton rows={5} label={t("Settings load ho rahi hain")} />
    </div>
  );
}
