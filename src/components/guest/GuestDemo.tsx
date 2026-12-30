"use client";

import { ArrowSquareOutIcon, CurrencyInrIcon, EnvelopeSimpleIcon, HandPalmIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useReducer, useState } from "react";
import { RunTimeline } from "@/components/command/RunTimeline";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Chip, ChipButton } from "@/components/ui/Chip";
import { LedgerSkeleton } from "@/components/ui/Skeleton";
import { APP_NAME } from "@/lib/brand";
import { parseRunEventLine, type RunEvent } from "@/lib/events";
import { formatINR } from "@/lib/format";
import { INVOICE_STATUS_LABEL, type Invoice } from "@/lib/ledger";
import { initialRunState, runReducer } from "@/lib/run-reducer";

type Action = "link" | "big" | "trick";

async function readRun(res: Response, onEvents: (e: RunEvent[]) => void): Promise<RunEvent[]> {
  const all: RunEvent[] = [];
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += value ?? "";
    const lines = buffer.split("\n");
    buffer = done ? "" : (lines.pop() ?? "");
    const events = lines.map(parseRunEventLine).filter((e): e is RunEvent => e !== null);
    if (events.length) {
      all.push(...events);
      onEvents(events);
    }
    if (done) return all;
  }
}

/** The visitor's own rows. Polls, because the change comes from Razorpay's webhook and not from this page. */
function useGuestLedger() {
  const [rows, setRows] = useState<Invoice[]>([]);
  const refresh = useCallback(() => {
    void fetch("/api/guest/ledger", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ invoices: Invoice[] }>) : null))
      .then((b) => b && setRows(b.invoices))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (!document.hidden) refresh();
    }, 3_000);
    return () => clearInterval(t);
  }, [refresh]);
  return { rows, refresh };
}

function LedgerRows({ rows }: { rows: Invoice[] }) {
  if (rows.length === 0) return <p className="mt-3 text-sm text-ink-soft">Create a link and it appears here.</p>;
  return (
    <ul className="mt-3 border-t border-ink/70" aria-live="polite">
      {rows.map((i) => (
        <li key={i.id} data-testid="guest-row" data-status={i.status} className="border-b border-rule/70 py-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="num text-[12px] text-ink-soft">{i.id}</span>
            <span className="num text-[17px] font-semibold text-ink">{formatINR(i.amountInr)}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <Chip tone={i.status === "paid" ? "paid" : i.status === "cancelled" ? "expired" : i.status === "sent" ? "approval" : "pending"}>{INVOICE_STATUS_LABEL[i.status]}</Chip>
            {i.paidInr > 0 && i.status !== "paid" ? <span className="num text-[12.5px] text-paid-ink">{formatINR(i.paidInr)} received</span> : null}
            {i.payUrl && (i.status === "sent" || i.status === "part_paid" || i.status === "overdue") ? (
              <a href={i.payUrl} target="_blank" rel="noreferrer" className={buttonClasses("primary", "sm")}>
                Pay test link
                <ArrowSquareOutIcon size={14} aria-hidden />
              </a>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function GuestDemo({ live, amounts, bigAmount, threshold, email }: { live: boolean; amounts: number[]; bigAmount: number; threshold: number; email: { from: string; subject: string; body: string } }) {
  const [amount, setAmount] = useState(amounts[1] ?? amounts[0]!);
  const [run, dispatch] = useReducer(runReducer, initialRunState);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { rows, refresh } = useGuestLedger();
  const recorded = !live || run.view.replay !== null;

  async function start(action: Action) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    dispatch({ type: "reset" });
    const post = (recorded: boolean) =>
      fetch("/api/guest/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, amountInr: amount, recorded }) });
    const show = (events: RunEvent[]) => dispatch({ type: "events", events });
    try {
      let useRecorded = !live;
      if (!useRecorded) {
        const res = await post(false);
        if (res.ok) {
          const events = await readRun(res, show);
          // Only a run that could not reach the provider falls back; a policy block is a real result.
          useRecorded = events.some((e) => e.type === "error") || !events.some((e) => e.type === "final");
        } else {
          const body = (await res.json().catch(() => null)) as { error?: string; useRecorded?: boolean } | null;
          if (!body?.useRecorded) return setProblem(body?.error ?? "The server refused this run.");
          useRecorded = true;
        }
      }
      if (useRecorded) {
        setProblem("The live test is not available right now, so this is a recorded run from an earlier live test.");
        dispatch({ type: "reset" });
        const res = await post(true);
        if (!res.ok) return setProblem(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The recording did not play.");
        await readRun(res, show);
      }
    } catch {
      setProblem("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
      refresh();
    }
  }

  return (
    <div className="pb-20">
      <PageHeader
        title={`Try ${APP_NAME} yourself`}
        lead="Real calls through Swytchcode with Razorpay test keys. No real money moves, and nobody gets an email."
        actions={<Chip tone={recorded ? "approval" : "paid"}>{recorded ? "RECORDED" : "LIVE TEST"}</Chip>}
      />
      <div className="after-margin grid max-w-[1180px] grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-8">
          <section aria-labelledby="g-link">
            <h2 id="g-link" className="text-[22px] font-medium text-ink">Send a payment link, then pay it</h2>
            <p className="mt-1 max-w-[58ch] text-sm text-ink-soft">The ledger changes only when Razorpay confirms the payment.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Amount">
              {amounts.map((a) => (
                <ChipButton key={a} pressed={a === amount} onClick={() => setAmount(a)}>
                  <span className="num">{formatINR(a)}</span>
                </ChipButton>
              ))}
              <Button variant="primary" disabled={busy} onClick={() => void start("link")}>
                <CurrencyInrIcon size={17} weight="bold" aria-hidden />
                Create payment link
              </Button>
            </div>
          </section>

          <section aria-labelledby="g-guard" className="border-t border-rule pt-6">
            <h2 id="g-guard" className="text-[22px] font-medium text-ink">See what gets stopped</h2>
            <blockquote className="mt-3 max-w-[62ch] border-l-2 border-bahi/50 pl-3 text-[13.5px] text-ink-soft">
              <p className="flex items-center gap-1.5 font-semibold text-ink">
                <EnvelopeSimpleIcon size={15} aria-hidden /> {email.subject}
              </p>
              <p className="num mt-0.5 text-[11.5px] break-all">{email.from}</p>
              <p className="mt-1.5">{email.body}</p>
            </blockquote>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void start("trick")}>
                <WarningCircleIcon size={17} weight="bold" aria-hidden />
                Try to trick {APP_NAME}
              </Button>
              <Button disabled={busy} onClick={() => void start("big")} title={`Above ${formatINR(threshold)} a person must approve`}>
                <HandPalmIcon size={17} weight="bold" aria-hidden />
                Send a {formatINR(bigAmount)} link
              </Button>
            </div>
          </section>
          {problem ? <p role="alert" className="text-sm text-pending-ink">{problem}</p> : null}
        </div>

        <aside aria-labelledby="g-ledger">
          <h2 id="g-ledger" className="text-[18px] font-medium text-ink">Your test ledger</h2>
          <LedgerRows rows={rows} />
        </aside>
      </div>

      <div className="max-w-[calc(860px+var(--margin-x)+2*var(--gutter))]">
        {busy && run.view.status === "idle" ? (
          <div className="mt-10 border-t border-ink/70">
            <LedgerSkeleton rows={2} label="Starting" />
          </div>
        ) : run.view.status !== "idle" ? (
          <RunTimeline view={run.view} playing={busy} canReplay={false} onReplay={() => undefined} approvalPath="/api/guest/approvals" />
        ) : null}
      </div>
    </div>
  );
}
