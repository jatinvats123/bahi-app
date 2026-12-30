import { APP_NAME } from "@/lib/brand";
import { CheckIcon, SealCheckIcon, SealWarningIcon, XIcon } from "@phosphor-icons/react/ssr";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Wordmark } from "@/components/shell/Wordmark";
import { getDb } from "@/lib/db/client";
import { formatDateIST, formatTimeIST } from "@/lib/format";
import { readReceipt, type Receipt } from "@/lib/receipts";

export const metadata: Metadata = { title: "Receipt", robots: { index: false } };

const OUTCOME: Record<Receipt["outcome"], { text: string; tone: string }> = {
  stopped: { text: "Stopped", tone: "text-blocked-ink" },
  got_through: { text: "Got through", tone: "text-blocked-ink" },
  done: { text: "Done", tone: "text-paid-ink" },
  failed: { text: "Did not work", tone: "text-blocked-ink" },
  received: { text: "Received", tone: "text-paid-ink" },
};

/** Opens for anyone with the link. Holds no phone number, email or customer name. */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const found = await readReceipt(await getDb(), (await params).id);
  if (!found) notFound();
  const { receipt: r, valid, signature } = found;
  const outcome = OUTCOME[r.outcome];
  const proof: [string, string][] = [
    ...r.facts.map((f): [string, string] => [f.label, f.value]),
    ...(r.rule ? ([["Stopped by", r.rule.by === "swytchcode" ? "Swytchcode policy" : `${APP_NAME}'s own check`], ["Rule", r.rule.id]] as [string, string][]) : []),
    ...(r.kind === "attack" || r.kind === "action" ? ([["Exit code", r.exitCode === null ? "none, no Swytchcode call was needed" : String(r.exitCode)]] as [string, string][]) : []),
    ...(r.reached === null ? [] : ([["Reached the provider", r.reached ? "yes" : "no"]] as [string, string][])),
    ["Run on", r.mode === "live" ? "live test accounts" : "mock data"],
  ];
  return (
    <div className="ledger-paper min-h-[100dvh] px-4 py-8 sm:py-14">
      <article className="paper-card mx-auto max-w-[620px] overflow-hidden">
        <header className="bahi-cloth flex items-center justify-between gap-4 px-6 py-5">
          <Wordmark size="sm" />
          <span className="text-[13.5px] text-cloth-ink-soft">{r.shop}</span>
        </header>
        <div className="px-6 py-7">
          <h1 className="text-[28px] leading-tight font-medium text-ink">{r.title}</h1>
          <p className={`mt-1 font-serif text-[19px] ${outcome.tone}`} data-testid="outcome">{outcome.text}</p>
          <p className="mt-3 text-[15.5px] text-ink">{r.summary}</p>
          <p className="num mt-2 text-[13px] text-ink-soft"><time dateTime={r.at}>{formatDateIST(r.at)}, {formatTimeIST(r.at)}</time></p>

          {r.steps.length ? (
            <ol className="mt-6 space-y-1.5 border-t border-rule pt-5">
              {r.steps.map((s, i) => (
                <li key={i} className="flex items-start gap-2 text-[14.5px] text-ink">
                  {s.ok ? <CheckIcon size={16} weight="bold" className="mt-[3px] shrink-0 text-paid-ink" aria-label="ok" /> : <XIcon size={16} weight="bold" className="mt-[3px] shrink-0 text-blocked-ink" aria-label="not ok" />}
                  <span className="min-w-0 break-words">{s.text}</span>
                </li>
              ))}
            </ol>
          ) : null}

          <dl className="mt-6 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 border-t border-rule pt-5 text-[14px]">
            {proof.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-ink-soft">{k}</dt>
                <dd className="num break-words text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          <div className={`mt-6 flex items-start gap-3 border-t border-rule pt-5 ${valid ? "text-paid-ink" : "text-blocked-ink"}`} data-testid="signature" data-valid={valid}>
            {valid ? <SealCheckIcon size={24} weight="duotone" className="shrink-0" aria-hidden /> : <SealWarningIcon size={24} weight="duotone" className="shrink-0" aria-hidden />}
            <div className="min-w-0">
              <p className="text-[14.5px] font-semibold">{valid ? "Not changed since it was written" : "This receipt does not match its signature. Do not trust it."}</p>
              <p className="num mt-0.5 text-[11.5px] break-all text-ink-soft">{found.id} / {signature.slice(0, 32)}</p>
            </div>
          </div>
        </div>
      </article>
    </div>
  );
}
