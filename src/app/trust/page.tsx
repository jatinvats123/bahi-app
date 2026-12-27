import type { Metadata } from "next";
import Link from "next/link";
import { GuardrailsPanel } from "@/components/settings/GuardrailsPanel";
import { PageHeader } from "@/components/shell/PageHeader";
import { LimitsForm } from "@/components/trust/LimitsForm";
import { Card, CardHeader } from "@/components/ui/Card";
import { Chip, type ChipTone } from "@/components/ui/Chip";
import { shopPage } from "@/lib/auth/session";
import { getRunHistory } from "@/lib/data";
import { getEnv } from "@/lib/env";
import { formatDateIST, formatTimeIST } from "@/lib/format";
import { AUDIT_DAYS, loadAudit, type AuditDecision, type AuditRow } from "@/lib/guardrails/audit";
import { guardrailStatus } from "@/lib/guardrails/status";
import type { Translate } from "@/lib/i18n/core";
import { getT } from "@/lib/i18n/server";
import { swytchcodeText } from "@/lib/swytch/runtime";
import { toolById } from "@/lib/swytch/tools";
import { currentShop, tenantId } from "@/lib/tenant";
import { INTEGRATION_LABEL } from "@/lib/verbs";

export const metadata: Metadata = { title: "Trust" };

const KIND: Record<AuditDecision, { label: string; one: string; tone: ChipTone }> = {
  allowed: { label: "Kaam hue", one: "Hua", tone: "paid" },
  blocked: { label: "Roke gaye", one: "Roka", tone: "blocked" },
  approval: { label: "Approval", one: "Approval", tone: "approval" },
  failed: { label: "Nahi ho paye", one: "Nahi hua", tone: "pending" },
};
const KINDS = Object.keys(KIND) as AuditDecision[];
const SHOWN = 60;

/** What happened, without who or how much: names, addresses, amounts and message texts never reach this page. */
function what(r: AuditRow, t: Translate): string {
  if (r.tool.startsWith("auth connect")) return t("Account joda");
  if (r.tool.startsWith("auth disconnect")) return t("Account hataya");
  const def = toolById(r.tool);
  if (!def) return r.tool;
  return t(r.decision === "allowed" ? def.done : def.running);
}

export default function TrustPage({ searchParams }: { searchParams: Promise<{ kind?: string | string[] }> }) {
  return shopPage(async (me) => {
    const t = await getT();
    const { kind } = await searchParams;
    const only = KINDS.find((k) => k === kind) ?? null;
    const env = getEnv();
    const shop = currentShop();
    const { source, runs } = await getRunHistory();
    const audit = await loadAudit({
      projectDir: env.SWYTCHCODE_PROJECT_DIR ?? process.cwd(),
      runs: source === "live" || env.SWYTCH_MODE === "mock" ? runs : [],
      swytchcode: env.SWYTCH_MODE === "live",
      policyCli: async () => (await swytchcodeText(["audit", "policy", "--tenant", tenantId(), "--json", "-n", "200"])).stdout,
      limit: 1_000,
    });
    const guard = await guardrailStatus(t);
    const count = (k: AuditDecision) => audit.rows.filter((r) => r.decision === k).length;
    const rows = (only ? audit.rows.filter((r) => r.decision === only) : audit.rows).slice(0, SHOWN);
    const title = new Map(guard.policies.map((p) => [p.id as string, p.title]));

    return (
      <div className="pb-16">
        <PageHeader title={t("Trust")} lead={t("Pichhle {days} din mein Bahi ne aapke liye kya kiya, kya roka aur kya poocha. Swytchcode ke record se, sirf aapki dukaan ka.", { days: AUDIT_DAYS })} />
        <div className="after-margin grid max-w-[1180px] gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            <dl className="grid grid-cols-2 gap-x-5 gap-y-4 border-y border-rule py-4 sm:grid-cols-4">
              {KINDS.map((k) => (
                <div key={k}>
                  <dt className="text-[13px] font-semibold text-ink-soft">{t(KIND[k].label)}</dt>
                  <dd className="mt-1 font-serif text-[28px] leading-none font-medium tabular-nums text-ink" data-trust={k}>{count(k)}</dd>
                </div>
              ))}
            </dl>
            <Card labelledBy="log-title">
              <CardHeader id="log-title" title={t("Record")} hint={t("Customer ke naam, email, number, amount aur message yahan nahi dikhte.")} />
              <nav aria-label={t("Record chhaanto")} className="flex flex-wrap gap-2 border-b border-rule/70 px-4 py-3">
                {[null, ...KINDS].map((k) => (
                  <Link key={k ?? "all"} href={k ? `/trust?kind=${k}` : "/trust"} aria-current={k === only ? "true" : undefined} className={`inline-flex min-h-8 items-center rounded-full border px-3 text-[13px] font-medium ${k === only ? "border-ink bg-ink text-paper" : "border-rule bg-paper-raised text-ink-soft hover:border-ink-faint hover:text-ink"}`}>
                    {k ? t(KIND[k].label) : t("Sab")}
                  </Link>
                ))}
              </nav>
              {audit.note ? <p role="status" className="border-b border-rule/70 px-4 py-3 text-[13px] text-pending-ink">{t("Swytchcode ka record abhi poora nahi padh paaye. Neeche ki list adhoori ho sakti hai.")}</p> : null}
              {rows.length ? (
                <ul>
                  {rows.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-rule/50 px-4 py-2.5 last:border-b-0">
                      <span className="min-w-0 flex-1 basis-[220px]">
                        <span className="text-[14.5px] text-ink">{what(r, t)}</span>
                        <span className="ml-2 text-[12.5px] text-ink-soft">{r.integration ? INTEGRATION_LABEL[r.integration] : ""}</span>
                        {r.policyId && r.decision !== "allowed" ? <span className="block text-[12.5px] text-ink-soft">{title.get(r.policyId) ?? r.policyId}{r.noNetwork && r.decision === "blocked" ? `. ${t("Bahar kuch nahi gaya.")}` : ""}</span> : null}
                      </span>
                      <span className="flex items-center gap-2">
                        {r.runId ? <Link href={`/activity/${r.runId}`} className="text-[12.5px] font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Dekhein")}</Link> : null}
                        <Chip tone={KIND[r.decision].tone}>{t(KIND[r.decision].one)}</Chip>
                        <time dateTime={r.ts} className="num text-[12px] whitespace-nowrap text-ink-faint-text">{formatDateIST(r.ts)}, {formatTimeIST(r.ts)}</time>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-5 text-sm text-ink-soft">{only ? t("Is hisse mein kuch nahi.") : t("Abhi tak kuch nahi hua. Pehla payment link banate hi yahan dikhega.")}</p>
              )}
            </Card>
          </div>
          <div className="min-w-0 space-y-6">
            <Card labelledBy="limits-title">
              <CardHeader id="limits-title" title={t("Aapki seema")} hint={t("Ye niyam Swytchcode mein lagte hain, isliye Bahi bhi inhe tod nahi sakta.")} />
              <LimitsForm key={`${shop.approvalThresholdInr}-${shop.refundBlockThresholdInr}`} approvalInr={shop.approvalThresholdInr} refundInr={shop.refundBlockThresholdInr} canChange={me.role === "owner"} />
            </Card>
            <GuardrailsPanel status={guard} />
          </div>
        </div>
      </div>
    );
  });
}
