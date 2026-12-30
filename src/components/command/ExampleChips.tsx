"use client";

import { ChipButton } from "@/components/ui/Chip";
import type { ClientName } from "@/lib/agent/resolve-client";
import { useT } from "@/lib/i18n/client";
import { SCENARIOS } from "@/lib/scenarios";

/** What the owner could say: the demo scenarios in the sample shop, else the shop's own first customer. */
function examples(clients: ClientName[]): { id: string; label: string; command: string }[] {
  if (clients.some((c) => c.id === "cl_sharma")) return SCENARIOS.filter((s) => s.chip);
  const own = clients[0] ? [`Send ${clients[0].name} an invoice for 5,000`] : [];
  return [...own, "Who is late? Remind everyone", "Give me today's summary"].map((command) => ({ id: command, label: command, command }));
}

export function ExampleChips({ clients, onPick, disabled }: { clients: ClientName[]; onPick: (command: string) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <div className="mt-3">
      <p id="examples-label" className="sr-only">
        {t("Example commands")}
      </p>
      <ul aria-labelledby="examples-label" className="flex flex-wrap gap-2">
        {examples(clients).map((ex) => (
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
