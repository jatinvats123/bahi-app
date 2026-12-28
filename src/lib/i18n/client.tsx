"use client";

import { createContext, Fragment, useContext, useMemo, type ReactNode } from "react";
import { translator, type Dictionary, type Lang, type Translate } from "./core";

const Ctx = createContext<{ lang: Lang; t: Translate }>({ lang: "hinglish", t: translator({}) });

/** The layout passes only the chosen language's texts to the browser. */
export function LanguageProvider({ lang, dict, said, children }: { lang: Lang; dict: Dictionary; said?: Dictionary; children: ReactNode }) {
  const value = useMemo(() => ({ lang, t: translator(dict, said) }), [lang, dict, said]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useT = (): Translate => useContext(Ctx).t;
export const useLang = (): Lang => useContext(Ctx).lang;

/** A sentence with styled parts, so each language can put them in its own order: <Rich text="Aaj {a} aana baaki" parts={{ a: <b>5</b> }} />. */
export function Rich({ text, parts }: { text: string; parts: Record<string, ReactNode> }) {
  const t = useT();
  return t(text)
    .split(/(\{\w+\})/)
    .map((piece, i) => <Fragment key={i}>{/^\{\w+\}$/.test(piece) ? parts[piece.slice(1, -1)] : piece}</Fragment>);
}
