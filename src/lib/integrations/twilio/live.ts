import "server-only";
import { getEnv } from "../../env";
import { FIRST_SHOP, tenantId } from "../../tenant";
import { liveCall } from "../live-call";
import { failure, success } from "../result";
import type { WhatsappAdapter } from "../types";
import { MessageRawSchema, messageBody } from "./parse";

/** Env still needed before WhatsApp works. Empty = ready. The number belongs to the first shop; others use email. */
export function whatsappMissing(): string[] {
  const env = getEnv();
  if (tenantId() !== FIRST_SHOP) return ["a WhatsApp number of this shop"];
  return (["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM"] as const).filter((k) => !env[k]);
}

/** The address Twilio calls, exactly as it must be typed into the Twilio console (the signature covers it). */
export function twilioWebhookUrl(): string {
  return `${getEnv().BAHI_PUBLIC_URL.replace(/\/$/, "")}/api/webhooks/twilio`;
}

/** WhatsApp through Swytchcode. The account secret is with `swy auth connect twilio`, never in a request here. */
export function createWhatsappLive(): WhatsappAdapter {
  return {
    async send(input, ctx) {
      const env = getEnv();
      if (whatsappMissing().length) return failure({ kind: "not_found", message: `WhatsApp is not set up: ${whatsappMissing().join(", ")}` });
      const url = twilioWebhookUrl();
      const body = messageBody(input, env.TWILIO_WHATSAPP_FROM!, url.startsWith("https://") ? url : undefined);
      const r = await liveCall("whatsappSend", { params: { AccountSid: env.TWILIO_ACCOUNT_SID! }, body }, MessageRawSchema, { ctx, summary: input.to.replace(/\d(?=\d{4})/g, "x"), what: "Twilio message" });
      return r.ok ? success({ id: r.value.sid }, r.ms) : r;
    },
  };
}

const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

/**
 * The bytes of a photo or voice note. The one read that cannot go through Swytchcode: its replies
 * are JSON and capped at 100 KB. The address comes from a signed webhook, must be Twilio's own API
 * host for this account, and the credentials are dropped by fetch when Twilio redirects to its CDN.
 */
export async function fetchMedia(url: string): Promise<Uint8Array> {
  const env = getEnv();
  const u = new URL(url);
  if (u.protocol !== "https:" || u.host !== "api.twilio.com" || !u.pathname.startsWith(`/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/`)) throw new Error("media address is not this Twilio account");
  const res = await fetch(u, { headers: { authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64")}` }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Twilio media answered ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES) throw new Error("media is too large");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_MEDIA_BYTES) throw new Error("media is too large");
  return bytes;
}
