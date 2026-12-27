/**
 * Takes the private parts out of a customer's reply before it may train anything: names Bahi knows,
 * then links, emails, UPI ids, every number and amount, also when written in words. Pure.
 */
const BIG = "sau|hazaar|hazar|hajar|hazaaron|lakh|lac|lakhs|crore|hundred|thousand";
const HINDI_NUMBERS = "सौ|हज़ार|हजार|लाख|करोड़|डेढ़|ढाई";
/** Everyday words that are also names' parts; replacing them would spoil the sentence. */
const KEEP = new Set(["ji", "sir", "madam", "bhai", "the", "and", "traders", "sweets", "electronics", "store", "stores", "shop", "enterprises"]);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function anonymise(text: string, names: readonly string[]): string {
  const parts = [...new Set(names.flatMap((n) => [n, ...n.split(/\s+/)]).map((n) => n.trim()).filter((n) => n.length > 2 && !KEEP.has(n.toLowerCase())))].sort((a, b) => b.length - a.length);
  let t = text.replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "[LINK]").replace(/[\w.+-]+@[\w-]+(?:\.[\w.-]+)?/g, "[ID]");
  if (parts.length) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "giu"), "[NAME]");
  return t
    // A name that is in no list, but is spoken to: "Sharma ji".
    .replace(/\b[A-Z][a-z]{2,}(?= (?:ji|bhai|sahab|saab|sir|madam)\b)/g, "[NAME]")
    .replace(/(?:₹|\brs\.?|\binr\b)\s*[\d,.]*\d[\d,.]*\s*(?:k|lakh|lac|hazaar|hazar|crore)?(?:\s*\/-)?/gi, "[AMOUNT]")
    .replace(/\b[a-z]*\d[\w,./-]*/gi, "[NUMBER]")
    .replace(/[०-९][०-९,./-]*/g, "[NUMBER]")
    // "pandrah hazaar", "dedh lakh": the word before is the number, however it is spelt.
    .replace(new RegExp(`(?:\\b[a-z]+\\s+)?\\b(?:${BIG})\\b(?:\\s+(?:${BIG}))*`, "gi"), "[AMOUNT]")
    .replace(new RegExp(`(?:[\\p{L}\\p{M}]+\\s+)?(?:${HINDI_NUMBERS})(?![\\p{L}\\p{M}])`, "gu"), "[AMOUNT]")
    .replace(/\s+/g, " ")
    .trim();
}
