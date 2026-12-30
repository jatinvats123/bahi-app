import { APP_NAME } from "../brand";

/**
 * Sensitive numbers that must never leave in outgoing text. Swytchcode's contains_pii finds
 * card numbers, but not PAN or Aadhaar, and no policy can read a base64 email body, so Bahi
 * scans the plain text itself before anything is encoded or sent. Pure module.
 */

export type PiiKind = "card" | "pan" | "aadhaar";

/** PAN: 5 letters, 4 digits, 1 letter. The word boundaries let a GSTIN pass (a PAN sits inside it). */
const PAN_RE = /\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b/i;

/** 12 digits in one run or as 4-4-4, not part of a longer number and not after a "+". */
const AADHAAR_RE = /(?<![\d+])(?<!\d[ -])\d{4}([ -]?)\d{4}\1\d{4}(?![ -]?\d)/g;

/** 13 to 19 digits, single spaces or dashes allowed between them. */
const CARD_RE = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;

/** Verhoeff checksum, the last digit of every Aadhaar number. */
export function verhoeffValid(digits: string): boolean {
  let c = 0;
  for (let i = 0; i < digits.length; i++) c = D[c]![P[i % 8]![Number(digits[digits.length - 1 - i])]!]!;
  return c === 0;
}

/**
 * 12 digits, first digit 2-9, Verhoeff valid. One phone number in ten also passes the checksum,
 * so 91 + a 10-digit mobile (6-9...) written without Aadhaar's 4-4-4 grouping counts as a phone.
 */
function isAadhaar(match: string): boolean {
  const digits = match.replace(/\D/g, "");
  if (!/^[2-9]/.test(digits) || !verhoeffValid(digits)) return false;
  return !(digits === match && /^91[6-9]/.test(digits));
}

export function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

export function hasCardNumber(text: string): boolean {
  return (text.match(CARD_RE) ?? []).some((m) => luhnValid(m.replace(/\D/g, "")));
}

export function findPii(text: string): PiiKind[] {
  const out: PiiKind[] = [];
  if (hasCardNumber(text)) out.push("card");
  if (PAN_RE.test(text)) out.push("pan");
  if ((text.match(AADHAAR_RE) ?? []).some(isAadhaar)) out.push("aadhaar");
  return out;
}

/** The same text with those numbers taken out, for the owner's own alerts. */
export function redactPii(text: string): string {
  return text
    .replace(CARD_RE, (m) => (luhnValid(m.replace(/\D/g, "")) ? "[card number]" : m))
    .replace(AADHAAR_RE, (m) => (isAadhaar(m) ? "[Aadhaar number]" : m))
    .replace(new RegExp(PAN_RE.source, "gi"), "[PAN]");
}

const LABEL: Record<PiiKind, string> = { card: "card number", pan: "PAN", aadhaar: "Aadhaar number" };

/** Every string inside a request (nested), joined for scanning. Provider ids and encoded bodies are not text. */
export function stringsIn(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(stringsIn).join("\n");
  if (value && typeof value === "object") {
    return Object.entries(value)
      .filter(([k]) => !/(^|_)id$|^raw$/i.test(k))
      .map(([, v]) => stringsIn(v))
      .join("\n");
  }
  return "";
}

/** Null when the text is safe to send, else a plain message that never repeats the number. */
export function piiProblem(value: unknown): string | null {
  const kinds = findPii(stringsIn(value));
  return kinds.length ? `Outgoing text contains a ${kinds.map((k) => LABEL[k]).join(" and ")}. ${APP_NAME} never sends these.` : null;
}

/** Policy id shown when Bahi's own check (not Swytchcode) stops the text. */
export const PII_CHECK_ID = "bahi-no-pan-aadhaar-card";
