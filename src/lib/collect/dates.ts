import { addDays, dayDiff, dayKey, weekday } from "./schedule";

/**
 * "kal", "agle hafte", "salary ke baad" -> a calendar day, worked out in code from the day the
 * message was sent. The model never picks a date. Pure module.
 */

export type DatePhrase =
  | { date: string; phrase: string }
  /** The customer named a time Bahi cannot pin to one day: ask the owner. */
  | { date: null; phrase: string };

/** Wages must be paid by the 7th of the next month, so "salary ke baad" is read as the 7th. */
export const SALARY_DAY = 7;
/** A date further away than this is not treated as a promise without asking the owner. */
export const MAX_PROMISE_DAYS = 30;

const DEVANAGARI: [RegExp, string][] = [
  [/परसों/g, " parso "], [/कल/g, " kal "], [/आज/g, " aaj "], [/अगले|अगला/g, " agle "], [/इस/g, " is "], [/हफ़्ते|हफ्ते|हफ्ता|सप्ताह/g, " hafte "],
  [/महीने|महीना/g, " mahine "], [/दिन/g, " din "], [/तारीख़|तारीख/g, " tarikh "], [/सैलरी|तनख्वाह|वेतन/g, " salary "], [/के बाद/g, " ke baad "], [/आखिर|अंत/g, " aakhir "],
  [/सोमवार/g, " somvar "], [/मंगलवार/g, " mangalvar "], [/बुधवार/g, " budhvar "], [/गुरुवार/g, " guruvar "], [/शुक्रवार/g, " shukravar "], [/शनिवार/g, " shanivar "], [/रविवार/g, " ravivar "],
  [/दिया|दिये|दी/g, " diya "], [/जल्दी/g, " jaldi "], [/दो/g, " do "], [/तीन/g, " teen "], [/एक/g, " ek "],
];

const NUM: Record<string, number> = { ek: 1, one: 1, a: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, dus: 10, ten: 10, pandrah: 15, fifteen: 15, bees: 20, twenty: 20 };
const N = `(\\d{1,3}|${Object.keys(NUM).join("|")})`;
const DAYS: [RegExp, number][] = [
  [/\b(ravivar|itvaa?r|sunday)\b/, 0], [/\b(somvaa?r|monday)\b/, 1], [/\b(mangalvaa?r|mangal|tuesday)\b/, 2], [/\b(budhvaa?r|budh|wednesday)\b/, 3],
  [/\b(guruvaa?r|brihaspativaa?r|thursday)\b/, 4], [/\b(shukra?vaa?r|friday)\b/, 5], [/\b(shanivaa?r|saturday)\b/, 6],
];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = `(${MONTHS.join("|")})[a-z]*`;
const NEXT = "(?:agle|agla|agli|next)";
const VAGUE = /\b(jaldi|soon|thode din|kuch din|few days|baad me(?:in)?|later|season|diwali|holi|eid|shaadi|(?:agle|agla|next) (?:mahine|mahina|month)|paise aate hi|payment aate hi)\b/;

function num(s: string): number {
  return NUM[s] ?? Number(s);
}

/** Day `d` of month `m` (0-based, may overflow), or null when that day does not exist. */
function ymd(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

/** The next time the calendar shows day `d`, today included. */
function nextDayOfMonth(base: string, d: number): string | null {
  const y = Number(base.slice(0, 4));
  const m = Number(base.slice(5, 7)) - 1;
  const here = ymd(y, m, d);
  return here && here >= base ? here : ymd(y, m + 1, d);
}

export function resolveDatePhrase(text: string, sentAt: Date): DatePhrase | null {
  const base = dayKey(sentAt);
  let t = ` ${text.toLowerCase().replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x966))} `;
  for (const [re, to] of DEVANAGARI) t = t.replace(re, to);
  t = t.replace(/[^\p{L}\p{N}/\-. ]/gu, " ").replace(/\s+/g, " ");

  const hits: { date: string | null; phrase: string }[] = [];
  /** Take a match out of the text, so "agle hafte" is not read again as something else. */
  const take = (re: RegExp, toDate: (m: RegExpExecArray) => string | null | undefined) => {
    const m = re.exec(t);
    if (!m) return;
    const date = toDate(m);
    t = `${t.slice(0, m.index)} | ${t.slice(m.index + m[0].length)}`;
    if (date !== undefined) hits.push({ date, phrase: m[0].trim() });
  };
  const year = Number(base.slice(0, 4));
  const month = Number(base.slice(5, 7)) - 1;
  /** Monday of the week after this one. */
  const nextMonday = addDays(base, ((8 - weekday(base)) % 7) || 7);

  // Already happened: "2 din pehle", "kal bhej diya".
  take(new RegExp(`\\b${N} (?:din|days?|hafte|weeks?) (?:pehle|pahle|ago|back)\\b`), () => undefined);
  take(/\b(?:kal|parson?|yesterday)\b[^|]{0,30}\b(?:diya|diye|di|kiya|kiye|bheja|bheje|gaya|gaye|tha|the|sent|paid|done)\b(?! ja)/, () => undefined);

  take(/\b(?:salary|pagaa?r|tankhwah|tankha|vetan)\b(?: (?:ke baad|aane (?:par|pe|ke baad)|milte hi|milne (?:par|pe)|credit))?/, () => nextDayOfMonth(base, SALARY_DAY));
  take(/\b(?:month end|end of (?:the |this )?month|mahine ke (?:end|aakhir|akhir|ant))\b/, () => new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10));

  for (const [re, wd] of DAYS) {
    const inWeek = (start: string) => addDays(start, (wd + 6) % 7);
    take(new RegExp(`\\b${NEXT} (?:hafte |hafta |week )?(?:ke |ka |on )?${re.source.slice(2, -2)}\\b`), () => inWeek(nextMonday));
    take(re, () => addDays(base, ((wd - weekday(base) + 7) % 7) || 7));
  }
  take(new RegExp(`\\b${NEXT} (?:hafte|hafta|week)\\b`), () => addDays(base, 7));
  take(new RegExp(`\\b${N}(?: ?(?:-|/|se|to|ya|or) ?| )?${N}? ?(din|days?|hafte|hafton|hafta|weeks?)\\b(?! (?:se|since))`), (m) => {
    const n = m[2] ? Math.max(num(m[1]!), num(m[2])) : num(m[1]!);
    return addDays(base, n * (/^(h|w)/.test(m[3]!) ? 7 : 1));
  });
  take(/\bhafte (?:bhar|ke andar|me(?:in)?|tak)\b|\bwithin a week\b/, () => addDays(base, 7));
  take(/\b(?:is|this) (?:hafte|week)\b/, () => addDays(base, (6 - weekday(base) + 7) % 7));

  take(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? ?${MONTH}\\b`), (m) => monthDay(Number(m[1]), MONTHS.indexOf(m[2]!)));
  take(new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b`), (m) => monthDay(Number(m[2]), MONTHS.indexOf(m[1]!)));
  take(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b|\b(\d{1,2})[/-](\d{1,2})\b/, (m) => (m[3] ? ymd((Number(m[3]) % 100) + 2000, Number(m[2]) - 1, Number(m[1])) : Number(m[5]) > 12 ? null : monthDay(Number(m[4]), Number(m[5]) - 1)));
  take(/\b(\d{1,2}) ?(?:tarikh|tareekh|tarik)\b|\b(\d{1,2})(?:st|nd|rd|th)\b/, (m) => nextDayOfMonth(base, Number(m[1] ?? m[2])));

  take(/\bday after tomorrow\b/, () => addDays(base, 2));
  take(/\bparson?\b/, () => addDays(base, 2));
  take(/\b(?:kal|tomorrow|tmrw)\b/, () => addDays(base, 1));
  take(/\b(?:aaj|today|tonight)\b/, () => base);

  if (!hits.length) {
    const v = VAGUE.exec(t);
    return v ? { date: null, phrase: v[0] } : null;
  }
  const phrase = hits.map((h) => h.phrase).join(", ");
  const days = new Set(hits.map((h) => h.date));
  const only = days.size === 1 ? hits[0]!.date : null;
  if (!only || dayDiff(base, only) < 0 || dayDiff(base, only) > MAX_PROMISE_DAYS) return { date: null, phrase };
  return { date: only, phrase };

  function monthDay(d: number, m: number): string | null {
    const here = ymd(year, m, d);
    return here && here >= base ? here : ymd(year + 1, m, d);
  }
}
