import "server-only";
import { cookies } from "next/headers";
import en from "@/locales/en.json";
import hi from "@/locales/hi.json";
import { LANG_COOKIE, toLang, translator, type Dictionary, type Lang, type Translate } from "./core";

const DICTIONARIES: Record<Lang, Dictionary> = { hinglish: {}, en, hi };

export async function getLang(): Promise<Lang> {
  return toLang((await cookies()).get(LANG_COOKIE)?.value);
}

export function dictionaryOf(lang: Lang): Dictionary {
  return DICTIONARIES[lang];
}

/** For server components. Client components use useT(). */
export async function getT(): Promise<Translate> {
  return translator(dictionaryOf(await getLang()));
}
