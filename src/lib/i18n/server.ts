import "server-only";
import { cookies } from "next/headers";
import en from "@/locales/en.json";
import hi from "@/locales/hi.json";
import saidEn from "@/locales/said.en.json";
import { LANG_COOKIE, toLang, translator, type Dictionary, type Lang, type Translate } from "./core";

const DICTIONARIES: Record<Lang, Dictionary> = { en, hi: { ...en, ...hi } };

export async function getLang(): Promise<Lang> {
  return toLang((await cookies()).get(LANG_COOKIE)?.value);
}

export function dictionaryOf(lang: Lang): Dictionary {
  return DICTIONARIES[lang];
}

/** Patterns for the sentences Bahi writes itself. There are only English ones, so Hindi shows those in English. */
export const saidOf = (): Dictionary => saidEn;

/** For server components. Client components use useT(). */
export async function getT(): Promise<Translate> {
  const lang = await getLang();
  return translator(dictionaryOf(lang), saidOf());
}
