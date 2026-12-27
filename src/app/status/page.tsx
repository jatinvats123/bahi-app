import type { Metadata } from "next";
import Link from "next/link";
import { RetryButton } from "@/components/settings/RetryButton";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardHeader } from "@/components/ui/Card";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { RefreshButton } from "@/components/ui/RefreshButton";
import { shopPage } from "@/lib/auth/session";
import { formatIST } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { getStatus, type JobStatus, type ProviderStatus } from "@/lib/status";
import { tenantDb } from "@/lib/tenant";

export const metadata: Metadata = { title: "Status" };

const STATE: Record<ProviderStatus["state"], { label: string; tone: ChipTone }> = {
  ok: { label: "Chal raha hai", tone: "paid" },
  trouble: { label: "Dikkat hai", tone: "blocked" },
  off: { label: "Connect nahi", tone: "neutral" },
  unused: { label: "Abhi use nahi hua", tone: "neutral" },
};

export default function StatusPage() {
  return shopPage(async (me) => {
    const t = await getT();
    const s = await getStatus(tenantDb());
    const trouble = s.providers.filter((p) => p.state === "trouble");
    const jobs = (id: string, title: string, empty: string, rows: JobStatus[], retry: boolean) => (
      <Card labelledBy={id}>
        <CardHeader id={id} title={title} />
        {rows.length ? (
          <ul>
            {rows.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule/70 px-4 py-3 last:border-b-0">
                <div className="min-w-0">
                  <p className="text-[14.5px] font-semibold text-ink">{t(j.what)}{j.about ? <span className="font-normal text-ink-soft">, {j.about}</span> : null}</p>
                  <p className="text-[13px] text-ink-soft">{j.problem ? `${t(j.problem)}. ` : ""}{retry ? "" : t("Agli koshish {when}", { when: formatIST(j.runAt) })}</p>
                </div>
                {retry && me.role === "owner" ? <RetryButton id={j.id} /> : null}
              </li>
            ))}
          </ul>
        ) : <p className="px-4 py-4 text-sm text-ink-soft">{empty}</p>}
      </Card>
    );
    return (
      <div className="pb-16">
        <PageHeader title={t("Status")} lead={trouble.length ? t("{names} mein dikkat hai. Ruka hua kaam line mein hai aur khud dobara hoga.", { names: trouble.map((p) => p.name).join(", ") }) : t("Sab theek chal raha hai.")} actions={<RefreshButton />} />
        <div className="after-margin grid max-w-[1180px] grid-cols-1 gap-6 xl:grid-cols-2">
          <Card labelledBy="providers-title">
            <CardHeader id="providers-title" title={t("Jude hue account")} />
            <ul>
              {s.providers.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-4 border-b border-rule/70 px-4 py-3.5 last:border-b-0" data-provider={p.id} data-state={p.state}>
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-ink">{p.name}</p>
                    <p className="text-[13.5px] text-ink-soft">{t(p.does)}</p>
                    <p className="mt-1 text-[13px] text-ink">
                      {p.okAt ? t("Pichhla kaam: {when}", { when: formatIST(p.okAt) }) : t("Abhi tak koi kaam nahi")}
                      {p.problem ? <span className="block text-blocked-ink">{t(p.problem)}, {formatIST(p.failedAt!)}</span> : null}
                    </p>
                  </div>
                  <Chip tone={STATE[p.state].tone}>{t(STATE[p.state].label)}</Chip>
                </li>
              ))}
            </ul>
            {s.providers.some((p) => p.state === "off") ? <p className="border-t border-rule/70 px-4 py-3 text-[13.5px]"><Link href="/settings#connections" className="font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Account connect karein")}</Link></p> : null}
          </Card>
          <div className="min-w-0 space-y-6">
            {jobs("failed-title", t("Jo nahi ho paya"), t("Kuch nahi. Sab kaam ho gaya."), s.failed, true)}
            {jobs("waiting-title", t("Line mein"), t("Line khaali hai."), s.waiting, false)}
            {s.regular.length ? jobs("regular-title", t("Apne aap chalta hai"), "", s.regular, false) : null}
          </div>
        </div>
      </div>
    );
  });
}
