import { APP_NAME } from "../brand";

/**
 * Interface languages. The Hinglish text in the code is the key; src/locales/en.json and hi.json
 * hold what is shown: English, or Hindi if chosen. Hinglish itself is never shown; `npm run check:text` lists a missing entry.
 *
 * Sentences Bahi writes itself (reasons, decisions, steps) are stored in Hinglish with names and amounts
 * already in them. said.en.json has their patterns, "{1} se bheja", and they are translated when shown,
 * so older records turn English too.
 */
export const LANGS = [
  { id: "en", label: "English", html: "en" },
  { id: "hi", label: "हिन्दी", html: "hi" },
] as const;
export type Lang = (typeof LANGS)[number]["id"];
export type Dictionary = Record<string, string>;
export type Vars = Record<string, string | number>;
export type Translate = (text: string, vars?: Vars) => string;

export const LANG_COOKIE = "bahi-lang";
/** For anyone who has not chosen, and for an old cookie that still says "hinglish". */
export const DEFAULT_LANG: Lang = "en";

export function toLang(v: string | null | undefined): Lang {
  return LANGS.find((l) => l.id === v)?.id ?? DEFAULT_LANG;
}

type Said = (text: string) => string;

/** Match a finished sentence against the patterns and put its names and amounts into the translation. */
export function saidTranslator(patterns: Dictionary, dict: Dictionary): Said {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const list = Object.entries(patterns)
    .filter(([k]) => /\{\d\}/.test(k))
    // The most specific pattern first: the one with the most fixed text.
    .sort(([a], [b]) => b.replace(/\{\d\}/g, "").length - a.replace(/\{\d\}/g, "").length)
    .map(([k, to]) => ({ to, re: new RegExp(`^${k.split(/\{\d\}/).map(esc).join("(.*?)")}$`, "s"), quoted: k.split(/\{\d\}/).map((p) => p.endsWith('"')) }));
  const seen = new Map<string, string>();
  const one = (text: string, depth: number): string => {
    const exact = patterns[text] ?? dict[text];
    if (exact !== undefined) return exact;
    for (const p of list) {
      const m = p.re.exec(text);
      // Customers' own words, in quotes, stay as they wrote them.
      if (m) return p.to.replace(/\{(\d)\}/g, (_, n: string) => (p.quoted[Number(n) - 1] || depth > 2 ? m[Number(n)]! : one(m[Number(n)]!, depth + 1)));
    }
    // "Rule. Reason why" and "date; risk" are two sentences written one after the other.
    for (const sep of ["; ", ". "]) {
      const parts = text.split(sep);
      if (parts.length > 1 && depth < 2) {
        const out = parts.map((x) => one(x, depth + 1));
        if (out.some((x, i) => x !== parts[i])) return out.join(sep);
      }
    }
    return text;
  };
  return (text) => {
    let out = seen.get(text);
    if (out === undefined) {
      if (seen.size > 2_000) seen.clear();
      seen.set(text, (out = one(text, 0)));
    }
    return out;
  };
}

export function translator(dict: Dictionary, patterns?: Dictionary): Translate {
  const said = patterns ? saidTranslator(patterns, dict) : null;
  return (text, vars) => {
    const out = (dict[text] ?? (said && !vars ? said(text) : text)).replace(/\bBahi\b/g, APP_NAME);
    return vars ? out.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : out;
  };
}
