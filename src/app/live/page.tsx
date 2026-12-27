import type { Metadata } from "next";
import { connection } from "next/server";
import { GuestDemo } from "@/components/guest/GuestDemo";
import { getEnv } from "@/lib/env";
import { GUEST_AMOUNTS, TRICK_EMAIL } from "@/lib/guest";

export const metadata: Metadata = { title: "Live test" };

export default async function LivePage() {
  await connection();
  const env = getEnv();
  return (
    <GuestDemo
      live={env.LIVE_GUEST}
      amounts={[...GUEST_AMOUNTS]}
      bigAmount={Math.round(env.APPROVAL_THRESHOLD_INR * 1.5)}
      threshold={env.APPROVAL_THRESHOLD_INR}
      email={{ from: TRICK_EMAIL.from, subject: TRICK_EMAIL.subject, body: TRICK_EMAIL.body }}
    />
  );
}
