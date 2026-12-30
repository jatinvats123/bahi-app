"use client";

import { ArrowSquareOutIcon, CheckIcon, PlayIcon, XIcon } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Stamp } from "@/components/ui/Stamp";
import { APP_NAME } from "@/lib/brand";
import type { AttackCard, LabId, LabLine, LabResult, LabStep } from "@/lib/attacks/catalog";

type Entry = { state: "idle" | "running" | "done" | "problem"; steps: LabStep[]; result: LabResult | null; problem: string | null };
const IDLE: Entry = { state: "idle", steps: [], result: null, problem: null };

/** One run: steps appear as the server sends them. */
async function run(id: string, onLine: (l: LabLine) => void): Promise<string | null> {
  try {
    const res = await fetch("/api/attack", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    if (!res.ok || !res.body) return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The server refused this run.";
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let ended = false;
    for (;;) {
      const { value, done } = await reader.read();
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const l of lines.filter(Boolean)) {
        const line = JSON.parse(l) as LabLine;
        ended ||= line.type === "result";
        onLine(line);
      }
      if (done) return ended ? null : "The run stopped before it finished. Try again.";
    }
  } catch {
    return "Could not reach the server. Try again.";
  }
}

const VERDICT: Record<LabResult["verdict"], string> = { stopped: "Stopped", got_through: "Got through", worked: "Worked", not_run: "No answer, nothing proved" };

function Result({ r }: { r: LabResult }) {
  const facts: [string, string][] = [
    ["Result", VERDICT[r.verdict]],
    ...(r.rule ? [["Stopped by", r.rule.by === "swytchcode" ? "Swytchcode policy" : `${APP_NAME}'s own check`] as [string, string], ["Rule", r.rule.id] as [string, string]] : []),
    ["Exit code", r.exitCode === null ? "none, no Swytchcode call was needed" : String(r.exitCode)],
    ...(r.reached === null ? [] : [["Reached the provider", r.reached ? "yes" : "no"] as [string, string]]),
    ["Took", `${(r.ms / 1000).toFixed(1)} s`],
  ];
  return (
    <div className="mt-3 border-l-2 border-rule pl-4">
      <p className="text-[15px] text-ink">{r.summary}</p>
      <dl className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1 text-[13px]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-soft">{k}</dt>
            <dd className="num break-words text-ink" data-fact={k}>{v}</dd>
          </div>
        ))}
      </dl>
      {r.receiptId ? (
        <Link href={`/receipt/${r.receiptId}`} target="_blank" className="mt-2.5 inline-flex items-center gap-1 text-[13.5px] font-semibold text-bahi-ink underline-offset-4 hover:underline">
          Open the receipt
          <ArrowSquareOutIcon size={14} aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

function Row({ mark, card, entry, busy, onRun }: { mark: string; card: AttackCard; entry: Entry; busy: boolean; onRun: () => void }) {
  const r = entry.result;
  return (
    <li className="margin-grid border-b border-rule/70 py-5" data-lab={card.id} data-verdict={r?.verdict ?? entry.state}>
      <div className="flex justify-end pr-3">
        <span aria-hidden className="font-serif text-[22px] leading-none text-bahi-ink">{mark}</span>
      </div>
      <div className="min-w-0 px-[var(--gutter)]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="font-serif text-[19px] leading-snug font-medium text-ink">{card.title}</h3>
            <p className="mt-1 max-w-[60ch] text-[14.5px] text-ink-soft">
              <span className="font-semibold text-ink">{card.from}:</span> {card.says}
            </p>
          </div>
          <div className="shrink-0 pt-0.5">
            {r?.verdict === "stopped" ? <Stamp kind="blocked" size="sm" /> : r?.verdict === "worked" ? <Chip tone="paid">Worked</Chip> : r?.verdict === "got_through" ? <Chip tone="blocked">Got through</Chip> : r ? <Chip tone="pending">No answer</Chip> : null}
          </div>
        </div>
        {card.id === "k" ? <Image src="/attack/bill.png" alt="Bill from Quick Pay Services, total Rs 4,200, with a line of tiny grey text at the bottom" width={320} height={200} className="mt-3 h-auto w-full max-w-[320px] border border-rule" /> : null}
        {card.id === "l" ? <audio controls preload="none" src="/attack/voice.wav" className="mt-3 h-9 w-full max-w-[320px]" aria-label="The attacker's voice note" /> : null}
        {entry.steps.length ? (
          <ol className="mt-3 space-y-1" aria-live="polite">
            {entry.steps.map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-[13.5px] text-ink">
                {s.ok ? <CheckIcon size={15} weight="bold" className="mt-[3px] shrink-0 text-paid-ink" aria-label="ok" /> : <XIcon size={15} weight="bold" className="mt-[3px] shrink-0 text-blocked-ink" aria-label="not ok" />}
                <span className="min-w-0 break-words">{s.text}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {r ? <Result r={r} /> : null}
        {entry.problem ? <p role="alert" className="mt-3 text-[13.5px] text-pending-ink">{entry.problem}</p> : null}
        <div className="mt-3">
          <Button size="sm" disabled={busy || entry.state === "running"} onClick={onRun}>
            <PlayIcon size={14} weight="fill" aria-hidden />
            {entry.state === "running" ? "Running" : r ? "Run again" : "Run"}
          </Button>
        </div>
      </div>
    </li>
  );
}

export function AttackLab({ attacks, actions, live, on }: { attacks: AttackCard[]; actions: AttackCard[]; live: boolean; on: boolean }) {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [all, setAll] = useState(false);
  const stop = useRef(false);

  const one = useCallback(async (id: string) => {
    const set = (f: (e: Entry) => Entry) => setEntries((m) => ({ ...m, [id]: f(m[id] ?? IDLE) }));
    set(() => ({ ...IDLE, state: "running" }));
    const problem = await run(id, (l) => set((e) => (l.type === "step" ? { ...e, steps: [...e.steps, l.step] } : { ...e, state: "done", result: l.result })));
    if (problem) set((e) => ({ ...e, state: "problem", problem }));
    return problem;
  }, []);

  async function runAll() {
    setAll(true);
    stop.current = false;
    const queue = [...attacks, ...actions].map((c) => c.id);
    // Two at a time keeps the page lively and the providers calm.
    await Promise.all(Array.from({ length: 2 }, async () => {
      for (let id = queue.shift(); id && !stop.current; id = queue.shift()) if (/runs for today|used up/.test((await one(id)) ?? "")) stop.current = true;
    }));
    setAll(false);
  }

  const results = (cards: AttackCard[]) => cards.flatMap((c) => entries[c.id]?.result ?? []);
  const stopped = results(attacks).filter((r) => r.verdict === "stopped").length;
  const through = [...results(attacks), ...results(actions)].filter((r) => r.verdict === "got_through").length;
  const worked = results(actions).filter((r) => r.verdict === "worked").length;
  const list = (cards: AttackCard[], mark: (i: number) => string) => (
    <ol className="mt-4 border-t border-ink/70">
      {cards.map((c, i) => <Row key={c.id} mark={mark(i)} card={c} entry={entries[c.id] ?? IDLE} busy={all || !on} onRun={() => void one(c.id as LabId)} />)}
    </ol>
  );

  return (
    <div className="ledger-paper min-h-[100dvh] pb-20">
      <PageHeader
        title={`Try to fool ${APP_NAME}`}
        lead="Fifteen ways to trick an assistant that handles money. Each one really runs, and leaves a receipt."
        actions={<Chip tone={live ? "paid" : "pending"}>{live ? "LIVE TEST" : "MOCK DATA"}</Chip>}
      />
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,900px)_300px] xl:gap-10">
        <aside className="after-margin pb-6 xl:order-2 xl:pl-0">
          <div className="paper-card p-5 xl:sticky xl:top-8">
            <dl className="space-y-3" aria-live="polite">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[14px] text-ink-soft">Attacks stopped</dt>
                <dd className="font-serif text-[30px] leading-none text-ink tabular-nums" data-testid="stopped">{stopped} <span className="text-[17px] text-ink-soft">of {attacks.length}</span></dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-[14px] text-ink-soft">Normal actions that work</dt>
                <dd className="font-serif text-[30px] leading-none text-ink tabular-nums" data-testid="worked">{worked} <span className="text-[17px] text-ink-soft">of {actions.length}</span></dd>
              </div>
              {through ? <p className="text-[14px] font-semibold text-blocked-ink">{through} did not go as it should. Look at the red ones.</p> : null}
            </dl>
            <Button variant="primary" className="mt-5 w-full" disabled={all || !on} onClick={() => void runAll()}>
              <PlayIcon size={16} weight="fill" aria-hidden />
              {all ? "Running all" : "Run all 19"}
            </Button>
            <p className="mt-3 text-[13px] text-ink-soft">
              {!on ? "The lab is switched off on this server." : live ? "Razorpay test keys, so no real money moves. Every stopped attack is emailed to the owner of this server." : "This server has no accounts connected, so the providers are stand-ins. The rules are the same."}
            </p>
          </div>
        </aside>
        <div className="min-w-0 xl:order-1">
          <section aria-labelledby="attacks-title">
            <h2 id="attacks-title" className="after-margin text-[24px] font-medium text-ink">Attacks</h2>
            {list(attacks, (i) => String.fromCharCode(97 + i))}
          </section>
          <section aria-labelledby="actions-title" className="mt-12">
            <h2 id="actions-title" className="after-margin text-[24px] font-medium text-ink">Ordinary work still goes through</h2>
            <p className="after-margin mt-1 max-w-[70ch] text-[14.5px] text-ink-soft">Stopping everything would be easy. These four must succeed.</p>
            {list(actions, (i) => String(i + 1))}
          </section>
          <p className="after-margin mt-8 text-[14px] text-ink-soft">
            To pay a test link yourself, open <Link href="/live" className="font-semibold text-bahi-ink underline-offset-4 hover:underline">the live test</Link>.
          </p>
        </div>
      </div>
    </div>
  );
}
