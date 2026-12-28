import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/account/SignInForm";
import { FrontPage } from "@/components/shell/FrontPage";
import { getSignedIn } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ invite?: string | string[]; next?: string | string[] }> }) {
  const { invite, next } = await searchParams;
  // Only to an approval page of this site: a link must never send someone elsewhere after signing in.
  const goTo = typeof next === "string" && /^\/approve\/[\w-]{32}$/.test(next) ? next : "/";
  const who = await getSignedIn();
  if (who?.member) redirect(goTo);
  return (
    <FrontPage>
      <SignInForm invite={typeof invite === "string" ? invite.slice(0, 100) : null} goTo={goTo} sample={getEnv().SWYTCH_MODE === "mock"} />
    </FrontPage>
  );
}
