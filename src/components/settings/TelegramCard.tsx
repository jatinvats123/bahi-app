"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/components/home/post";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader } from "@/components/ui/Card";
import { CopyId } from "@/components/ui/CopyId";
import { useToast } from "@/components/ui/Toast";
import { useT } from "@/lib/i18n/client";

/** Who writes with Bahi on Telegram. Nobody is recognised by name or number, only by the one-time link the owner gave them. */
export function TelegramCard({ chats, customers, canChange }: { chats: { customerId: string | null; name: string }[]; customers: { id: string; name: string }[]; canChange: boolean }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [link, setLink] = useState<{ who: string | null; url: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(what: "link" | "remove", who: string | null) {
    setBusy(true);
    const r = await post<{ url: string }>("/api/telegram", { do: what, customerId: who });
    setBusy(false);
    setLink(r.ok && r.url ? { who, url: r.url, message: r.message } : null);
    if (!r.url) toast.show({ tone: r.ok ? undefined : "error", title: r.message });
    router.refresh();
  }

  return (
    <Card labelledBy="telegram-title">
      <CardHeader id="telegram-title" title="Telegram" hint={t("Har insaan ka apna link. Jis phone par link khulega, bill aur raseed wahin aayenge.")} />
      <ul className="max-h-[420px] overflow-y-auto">
        {[{ id: null, name: t("Aap (owner)") }, ...customers].map((p) => {
          const chat = chats.find((c) => c.customerId === p.id);
          return (
            <li key={p.id ?? "owner"} className="border-b border-rule/70 px-4 py-3 last:border-b-0" data-telegram={p.id ?? "owner"}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14.5px] font-semibold text-ink">{p.name}</p>
                  <p className={`text-[13px] ${chat ? "text-paid-ink" : "text-ink-soft"}`}>{chat ? t("Juda hai: {name}", { name: chat.name || "Telegram" }) : t("Abhi nahi juda")}</p>
                </div>
                {!canChange ? null : chat ? <Button size="sm" disabled={busy} onClick={() => void act("remove", p.id)}>{t("Hata do")}</Button> : <Button size="sm" disabled={busy} onClick={() => void act("link", p.id)}>{t("Link banayein")}</Button>}
              </div>
              {link && link.who === p.id && !chat ? (
                <div className="mt-2 text-[13px] text-ink-soft" role="status">
                  <p className="num break-all text-ink">{link.url} <CopyId value={link.url} /></p>
                  <p className="mt-1">{t(link.message)} <a href={link.url} target="_blank" rel="noreferrer" className="font-semibold text-bahi-ink underline-offset-4 hover:underline">{t("Is phone par kholein")}</a></p>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
