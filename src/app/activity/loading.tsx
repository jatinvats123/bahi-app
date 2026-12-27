"use client";

import { useT } from "@/lib/i18n/client";
import { LedgerSkeleton } from "@/components/ui/Skeleton";

export default function Loading() {
  const t = useT();
  return (
    <div className="pt-28">
      <LedgerSkeleton rows={5} label={t("Activity load ho rahi hai")} />
    </div>
  );
}
