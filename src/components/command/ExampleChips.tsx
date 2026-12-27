"use client";

import { ChipButton } from "@/components/ui/Chip";
import type { ClientName } from "@/lib/agent/resolve-client";
import { useLang, useT } from "@/lib/i18n/client";
import { SCENARIOS } from "@/lib/scenarios";

/** What the owner could say: the demo scenarios in the sample shop, else the shop's own first customer. */
function examples(clients: ClientName[], english: boolean): { id: string; label: string; command: string }[] {
  if (clients.some((c) => c.id === "cl_sharma")) return SCENARIOS.filter((s) => s.chip).map((s) => (english ? { id: s.id, ...s.en } : s));
  const own = clients[0] ? [english ? `Send ${clients[0].name} an invoice for 5,000` : `${clients[0].name} ko 5,000 ka invoice bhejo`] : [];
  return [...own, ...(english ? ["Who is late? Remind everyone", "Give me today's summary"] : ["Kaun late hai? Sabko yaad dilao", "Aaj ka hisaab batao"])].map((command) => ({ id: command, label: command, command }));
}

export function ExampleChips({ clients, onPick, disabled }: { clients: ClientName[]; onPick: (command: string) => void; disabled?: boolean }) {
  const t = useT();
  const english = useLang() === "en";
  return (
    <div className="mt-3">
      <p id="examples-label" className="sr-only">
        {t("Example commands")}
      </p>
      <ul aria-labelledby="examples-label" className="flex flex-wrap gap-2">
        {examples(clients, english).map((ex) => (
          <li key={ex.id}>
            <ChipButton onClick={() => onPick(ex.command)} disabled={disabled} title={ex.command}>
              {ex.label}
            </ChipButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
