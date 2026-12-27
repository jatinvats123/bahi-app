"use client";

import type { ReactNode } from "react";
import { TAGLINE } from "@/lib/brand";
import { LanguagePicker } from "./LanguagePicker";
import { Wordmark } from "./Wordmark";

/** Pages without the app's navigation (sign in, setting up): the book's cover on one side, the page on the other. */
export function FrontPage({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="grid min-h-[100dvh] grid-rows-[auto_minmax(0,1fr)] bg-paper lg:grid-rows-1 lg:grid-cols-[minmax(280px,0.55fr)_minmax(0,1fr)]">
      <div className="bahi-cloth flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4 lg:flex-col lg:items-start lg:px-10 lg:py-12">
        <div>
          <Wordmark size="lg" />
          <p className="mt-2 font-serif text-[14px] text-cloth-ink-soft italic max-lg:hidden">{TAGLINE}</p>
        </div>
        <LanguagePicker onCloth />
      </div>
      <div className="px-5 py-8 sm:px-8 lg:px-14 lg:py-14">
        <div className={wide ? "max-w-[860px]" : "max-w-[440px]"}>{children}</div>
      </div>
    </div>
  );
}
