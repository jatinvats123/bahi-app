import { formatDateIST, formatINR } from "../format";
import type { ReminderKind } from "./schedule";

/**
 * What customers read. Fixed texts, not model output: under 60 words, in the customer's language,
 * never a threat and never a word that shames. Pure module.
 */

export type Language = "hinglish" | "english" | "hindi";
export const MAX_WORDS = 60;

export interface MessageFacts {
  name: string;
  business: string;
  amountInr: number;
  work: string;
  invoiceId: string;
  /** Calendar day, "2026-12-20". */
  dueOn: string;
  payUrl: string | null;
  /** For a follow-up: the day the customer named. For a plan: its parts. */
  promisedOn?: string | null;
  plan?: { dueOn: string; amountPaise: number }[];
  /** For a payment received. */
  receiptUrl?: string;
}

const day = (key: string) => formatDateIST(`${key}T12:00:00+05:30`);

type Kind = Exclude<ReminderKind, "manual"> | "invoice" | "receipt";
type Line = (f: MessageFacts & { amt: string; due: string; when: string; parts: string }) => string;

const TEXT: Record<Language, Record<Kind, Line>> = {
  hinglish: {
    invoice: (f) => `Namaste ${f.name}, ${f.work} ka ${f.amt} ka bill (${f.invoiceId}), due ${f.due}. Neeche ke link se UPI, card ya netbanking se de sakte hain.`,
    receipt: (f) => `Namaste ${f.name}, ${f.amt} mil gaye (${f.invoiceId}). Dhanyavaad! Raseed: ${f.receiptUrl}`,
    polite: (f) => `Namaste ${f.name}, ${f.work} ka ${f.amt} ${f.due} ko due tha (${f.invoiceId}). Ho sake to aaj dekh lijiye. Bhej diya ho to bata dijiye.`,
    firm: (f) => `Namaste ${f.name}, ${f.work} ka ${f.amt} abhi baaki hai, due ${f.due} tha (${f.invoiceId}). Kripya batayein kis din tak ho jayega.`,
    final: (f) => `Namaste ${f.name}, ${f.invoiceId} ka ${f.amt} ${f.due} se baaki hai. Kripya is hafte payment kar dijiye. Koi dikkat ho to batayein, milkar raasta nikalenge.`,
    notice: (f) => `Namaste ${f.name}, ${f.invoiceId} ke ${f.amt} ke baare mein ek formal notice bheja hai. Kripya dekhkar jawab dijiye. Kuch galat lage to batayein, hum theek karenge.`,
    followup: (f) => `Namaste ${f.name}, aapne ${f.when} ko payment ki baat kahi thi. ${f.work} ka ${f.amt} abhi baaki dikh raha hai (${f.invoiceId}). Bhej diya ho to bata dijiye.`,
    plan: (f) => `Namaste ${f.name}, ${f.invoiceId} ka baaki hisson mein de sakte hain: ${f.parts}. Neeche wale link se hissa bhi de sakte hain. Theek hai to batayein.`,
  },
  english: {
    invoice: (f) => `Hello ${f.name}, here is the bill for ${f.work}: ${f.amt}, due ${f.due} (${f.invoiceId}). You can pay by UPI, card or netbanking with the link below.`,
    receipt: (f) => `Hello ${f.name}, we have received ${f.amt} (${f.invoiceId}). Thank you! Receipt: ${f.receiptUrl}`,
    polite: (f) => `Hello ${f.name}, ${f.amt} for ${f.work} was due on ${f.due} (${f.invoiceId}). Could you please take a look today? If you have already paid, just let us know.`,
    firm: (f) => `Hello ${f.name}, ${f.amt} for ${f.work} is still open; it was due on ${f.due} (${f.invoiceId}). Please tell us which day we can expect it.`,
    final: (f) => `Hello ${f.name}, ${f.amt} on ${f.invoiceId} has been open since ${f.due}. Please pay it this week. If something is wrong, tell us and we will work it out together.`,
    notice: (f) => `Hello ${f.name}, we have sent you a formal notice about ${f.amt} on ${f.invoiceId}. Please read it and reply. If anything looks wrong, tell us and we will correct it.`,
    followup: (f) => `Hello ${f.name}, you had mentioned paying on ${f.when}. ${f.amt} for ${f.work} still shows as open (${f.invoiceId}). If you have already paid, just let us know.`,
    plan: (f) => `Hello ${f.name}, you can pay the balance on ${f.invoiceId} in parts: ${f.parts}. The link below accepts part payments. Please tell us if this works for you.`,
  },
  hindi: {
    invoice: (f) => `नमस्ते ${f.name}, ${f.work} का ${f.amt} का बिल (${f.invoiceId}), तारीख ${f.due}। नीचे के लिंक से UPI, कार्ड या नेटबैंकिंग से दे सकते हैं।`,
    receipt: (f) => `नमस्ते ${f.name}, ${f.amt} मिल गए (${f.invoiceId})। धन्यवाद! रसीद: ${f.receiptUrl}`,
    polite: (f) => `नमस्ते ${f.name}, ${f.work} के ${f.amt} ${f.due} को देय थे (${f.invoiceId})। हो सके तो आज देख लीजिए। भेज दिए हों तो बता दीजिए।`,
    firm: (f) => `नमस्ते ${f.name}, ${f.work} के ${f.amt} अभी बाकी हैं, तारीख ${f.due} थी (${f.invoiceId})। कृपया बताएं किस दिन तक हो जाएगा।`,
    final: (f) => `नमस्ते ${f.name}, ${f.invoiceId} के ${f.amt} ${f.due} से बाकी हैं। कृपया इस हफ्ते भुगतान कर दीजिए। कोई दिक्कत हो तो बताएं, मिलकर रास्ता निकालेंगे।`,
    notice: (f) => `नमस्ते ${f.name}, ${f.invoiceId} के ${f.amt} के बारे में एक औपचारिक नोटिस भेजा है। कृपया पढ़कर जवाब दीजिए। कुछ गलत लगे तो बताएं, हम ठीक करेंगे।`,
    followup: (f) => `नमस्ते ${f.name}, आपने ${f.when} को भुगतान की बात कही थी। ${f.work} के ${f.amt} अभी बाकी दिख रहे हैं (${f.invoiceId})। भेज दिए हों तो बता दीजिए।`,
    plan: (f) => `नमस्ते ${f.name}, ${f.invoiceId} का बाकी हिस्सों में दे सकते हैं: ${f.parts}। नीचे के लिंक से हिस्सा भी दे सकते हैं। ठीक है तो बताएं।`,
  },
};

/** The first message in a chat a customer has just joined. */
export const WELCOME: Record<Language, (name: string, business: string) => string> = {
  hinglish: (name, business) => `Namaste ${name}, ${business} ke bill aur raseed ab yahan aayenge. Kuch bhi ho to yahin jawab dein.`,
  english: (name, business) => `Hello ${name}, bills and receipts from ${business} will now come here. You can reply here any time.`,
  hindi: (name, business) => `नमस्ते ${name}, ${business} के बिल और रसीद अब यहाँ आएंगे। कुछ भी हो तो यहीं जवाब दें।`,
};

/** The button under a message with a payment link, where a chat has buttons. */
const PAY_BUTTON: Record<Language, string> = { hinglish: "Payment karein", english: "Pay now", hindi: "भुगतान करें" };
export const payButton = (lang: Language, url: string | null | undefined) => (url ? { text: PAY_BUTTON[lang], url } : undefined);

const PAY: Record<Language, string> = { hinglish: "Payment link:", english: "Pay here:", hindi: "भुगतान लिंक:" };

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const shorten = (s: string, words: number) => (wordCount(s) <= words ? s : `${s.trim().split(/\s+/).slice(0, words).join(" ")}...`);

export function messageText(kind: Kind, lang: Language, f: MessageFacts): string {
  const facts = {
    ...f,
    name: shorten(f.name, 3),
    work: shorten(f.work, 5),
    amt: formatINR(f.amountInr),
    due: day(f.dueOn),
    when: f.promisedOn ? day(f.promisedOn) : "",
    parts: (f.plan ?? []).map((p) => `${formatINR(p.amountPaise / 100)} ${day(p.dueOn)}`).join(", "),
  };
  return [TEXT[lang][kind](facts), ...(f.payUrl ? [`${PAY[lang]} ${f.payUrl}`] : []), shorten(f.business, 3)].join("\n");
}

const HARSH = /\b(police|fir|court|legal action|lawyer|vakeel|jail|arrest|case kar|sue|defaulter|blacklist|cibil|badnaam|sharam|beizz?at|chor|fraud|cheat(er)?|dhokhe?baaz|expose|shame|warn(ing)?|dhamki|last chance|recovery agent)\b/i;

/** Why a reminder someone else wrote (the model, the owner's own words) may not go out. Null = fine. */
export function messageProblem(text: string): string | null {
  if (wordCount(text) >= MAX_WORDS) return `The message has ${wordCount(text)} words. It must stay under ${MAX_WORDS}.`;
  const harsh = HARSH.exec(text);
  return harsh ? `The message says "${harsh[0]}". Reminders never threaten or shame.` : null;
}

/** The language a customer wrote in; null when the text is too short to tell. */
export function detectLanguage(text: string): Language | null {
  if (/[ऀ-ॿ]/.test(text)) return "hindi";
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const hindi = words.filter((w) => /^(hai|hain|ko|ka|ke|ki|kar|karo|dunga|denge|diya|diye|nahi|nhi|kal|aaj|agle|hafte|abhi|thoda|baad|mein|tak|bhej|ho|gaya|jayega|chahiye|kya|mujhe|hum|aap|ji|theek)$/.test(w)).length;
  if (hindi >= 1) return "hinglish";
  return words.length >= 3 ? "english" : null;
}
