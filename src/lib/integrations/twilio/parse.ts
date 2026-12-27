import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Twilio WhatsApp <-> domain. Pure. https://www.twilio.com/docs/messaging/api/message-resource */

export const MessageRawSchema = z.object({ sid: z.string(), status: z.string().optional() }).loose();

export interface OutgoingWhatsapp {
  to: string;
  text?: string;
  template?: { sid: string; variables: Record<string, string> };
}

export function messageBody(m: OutgoingWhatsapp, from: string, statusCallback?: string): Record<string, string> {
  return {
    To: `whatsapp:${m.to}`,
    From: `whatsapp:${from}`,
    ...(m.template ? { ContentSid: m.template.sid, ContentVariables: JSON.stringify(m.template.variables) } : { Body: m.text ?? "" }),
    ...(statusCallback ? { StatusCallback: statusCallback } : {}),
  };
}

/**
 * X-Twilio-Signature for a form webhook: the exact public URL, then every parameter name and
 * value in name order, HMAC-SHA1 with the account's auth token, base64.
 */
export function twilioSignature(url: string, params: URLSearchParams, token: string): string {
  const names = [...new Set(params.keys())].sort();
  const data = url + names.map((n) => [...new Set(params.getAll(n))].sort().map((v) => n + v).join("")).join("");
  return createHmac("sha1", token).update(data, "utf8").digest("base64");
}

export function validTwilioSignature(url: string, params: URLSearchParams, given: string | null, token: string): boolean {
  if (!given) return false;
  const a = Buffer.from(twilioSignature(url, params, token));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface IncomingWhatsapp {
  id: string;
  from: string;
  text: string;
  /** The message this one answers, when the customer used "reply". */
  repliedTo: string | null;
  media: { url: string; type: string }[];
}
export type TwilioEvent = { type: "message"; message: IncomingWhatsapp } | { type: "status"; id: string; status: string; errorCode: string | null } | null;

/** A signed webhook -> what it is. Null for anything Bahi does not use. */
export function parseTwilio(p: URLSearchParams): TwilioEvent {
  const id = p.get("MessageSid");
  if (!id) return null;
  const status = p.get("MessageStatus");
  if (status) return { type: "status", id, status, errorCode: p.get("ErrorCode") };
  // A WhatsApp user without a visible number arrives as whatsapp:CC.<id>; Bahi knows people by number only.
  const from = /^whatsapp:(\+\d{8,15})$/.exec(p.get("From") ?? "")?.[1];
  if (!from) return null;
  const media = Array.from({ length: Math.min(Number(p.get("NumMedia") ?? 0) || 0, 5) }, (_, i) => ({ url: p.get(`MediaUrl${i}`) ?? "", type: p.get(`MediaContentType${i}`) ?? "" })).filter((m) => m.url);
  return { type: "message", message: { id, from, text: (p.get("Body") ?? "").slice(0, 2000), repliedTo: p.get("OriginalRepliedMessageSid"), media } };
}
