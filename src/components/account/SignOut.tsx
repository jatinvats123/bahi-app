"use client";

import { SignOutIcon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/client";
import { authClient } from "./SignInForm";

export function SignOut() {
  const t = useT();
  const router = useRouter();
  return (
    <Button size="sm" onClick={() => void authClient.signOut().finally(() => { router.replace("/login"); router.refresh(); })}>
      <SignOutIcon size={15} weight="bold" aria-hidden />
      {t("Sign out")}
    </Button>
  );
}
