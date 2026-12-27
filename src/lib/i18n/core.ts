/**
 * Interface languages. The Hinglish text in the code is the key; src/locales/en.json and hi.json
 * hold the other two. A missing entry shows Hinglish, and `npm run check:text` lists it.
 */
export const LANGS = [
  { id: "hinglish", label: "Hinglish", html: "hi-Latn" },
  { id: "en", label: "English", html: "en" },
  { id: "hi", label: "हिन्दी", html: "hi" },
] as const;
export type Lang = (typeof LANGS)[number]["id"];
export type Dictionary = Record<string, string>;
export type Vars = Record<string, string | number>;
export type Translate = (text: string, vars?: Vars) => string;

export const LANG_COOKIE = "bahi-lang";

export function toLang(v: string | null | undefined): Lang {
  return LANGS.find((l) => l.id === v)?.id ?? "hinglish";
}

export function translator(dict: Dictionary): Translate {
  return (text, vars) => {
    const out = dict[text] ?? text;
    return vars ? out.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : out;
  };
}
