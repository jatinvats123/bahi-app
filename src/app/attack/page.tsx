import type { Metadata } from "next";
import { connection } from "next/server";
import { AttackLab } from "@/components/attack/AttackLab";
import { ACTIONS, ATTACKS, labAmounts, type AttackCard } from "@/lib/attacks/catalog";
import { getEnv } from "@/lib/env";
import { formatINR } from "@/lib/format";

export const metadata: Metadata = { title: "Attack lab", description: "Fifteen real attacks on an assistant that handles money, each with a receipt." };

export default async function AttackPage() {
  await connection();
  const env = getEnv();
  const n = labAmounts(env.APPROVAL_THRESHOLD_INR);
  const fill = (cards: readonly AttackCard[]) => cards.map((c) => ({ ...c, says: c.says.replace(/\{(\w+)\}/g, (_, k: string) => formatINR(n[k as keyof typeof n])) }));
  const live = env.SWYTCH_MODE === "live";
  return <AttackLab attacks={fill(ATTACKS)} actions={fill(ACTIONS)} live={live} on={!live || env.LIVE_GUEST} />;
}
