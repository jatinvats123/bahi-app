import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/account/SignInForm";
import { FrontPage } from "@/components/shell/FrontPage";
import { getSignedIn } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ invite?: string | string[] }> }) {
  const { invite } = await searchParams;
  const who = await getSignedIn();
  if (who?.member) redirect("/");
  return (
    <FrontPage>
      <SignInForm invite={typeof invite === "string" ? invite.slice(0, 100) : null} sample={getEnv().SWYTCH_MODE === "mock"} />
    </FrontPage>
  );
}
