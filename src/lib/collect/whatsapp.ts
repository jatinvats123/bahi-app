import "server-only";
import { and, eq } from "drizzle-orm";
import { runAgent, newRunId } from "../agent/orchestrator";
import type { Db } from "../db/client";
import { customers, jobs, messages } from "../db/schema";
import { getEnv } from "../env";
import type { Integrations } from "../integrations/types";
import { fetchMedia } from "../integrations/twilio/live";
import type { IncomingWhatsapp } from "../integrations/twilio/parse";
import { createRunPersister } from "../store/run-persister";
import { formatINR } from "../format";
import { getApprovalStore } from "../guardrails/approvals";
import { setStopped } from "../store/settings";
import { recordAction } from "./books";
import { answerDecision, latestDraft } from "./decide";
import { draftReady, MediaError, readBack, readMedia, saveDraft, toDraft, type Draft } from "./drafts";
import { handleReply } from "./replies";
import { listClients } from "../store/customers";
import { tenantId } from "../tenant";

/** WhatsApp messages coming in to the first shop's number (the caller sets the shop): orders from the owner, replies from customers, nothing from anyone else. */

type Media = { url: string; type: string };

/** Keep a verified message once, then let the worker handle it. A repeat (same MessageSid) changes nothing. */
export async function receiveWhatsapp(db: Db, m: IncomingWhatsapp): Promise<"queued" | "done" | "duplicate" | "unknown"> {
  const owner = getEnv().OWNER_WHATSAPP === m.from;
  const client = owner ? null : (await listClients(db)).find((c) => c.phone === m.from);
  const [about] = m.repliedTo ? await db.select().from(messages).where(and(eq(messages.providerId, m.repliedTo), eq(messages.workspace, tenantId()))) : [];
  const text = m.text.trim() || (m.media.length ? "(photo ya voice note)" : "");
  const fresh = await db
    .insert(messages)
    .values({ id: m.id, workspace: tenantId(), direction: "in", channel: "whatsapp", customerId: client?.id ?? null, invoiceId: about?.invoiceId ?? null, peer: m.from, body: text, kind: owner ? "owner" : client ? "customer" : "unknown", media: m.media, status: "received" })
    .onConflictDoNothing()
    .returning({ id: messages.id });
  if (!fresh.length) return "duplicate";
  if (!owner && !client) return "unknown";
  // Stop and start act at once: a stopped tenant's jobs do not run, so they cannot wait in the queue.
  if (owner && /^(stop|ruko|sab rok do|sab band karo|emergency stop)[.! ]*$/i.test(text)) {
    await setStopped(db, true, "WhatsApp");
    return "done";
  }
  if (owner && /^(start|chalu karo|wapas chalu karo|shuru karo)[.! ]*$/i.test(text)) {
    await setStopped(db, false, "WhatsApp");
    return "done";
  }
  await db.insert(jobs).values({ workspace: tenantId(), kind: "whatsapp.in", key: `wa:${m.id}`, payload: { messageId: m.id } }).onConflictDoNothing();
  return "queued";
}

/** Twilio says a message Bahi sent did not arrive. */
export async function whatsappFailed(db: Db, sid: string): Promise<boolean> {
  const [m] = await db.update(messages).set({ status: "failed" }).where(and(eq(messages.workspace, tenantId()), eq(messages.providerId, sid), eq(messages.direction, "out"), eq(messages.status, "sent"))).returning();
  if (!m?.invoiceId) return false;
  await db.insert(jobs).values({ workspace: m.workspace, kind: "whatsapp.fallback", key: `fallback:${m.id}`, payload: { messageId: m.id } }).onConflictDoNothing();
  return true;
}

export async function runWhatsappIn(db: Db, io: Integrations, messageId: string, now: Date): Promise<void> {
  const [m] = await db.select().from(messages).where(and(eq(messages.id, messageId), eq(messages.workspace, tenantId())));
  if (!m) return;
  if (m.kind === "customer" && m.customerId) {
    const [known] = await db.select({ id: customers.id }).from(customers).where(and(eq(customers.id, m.customerId), eq(customers.workspace, tenantId())));
    if (!known) return recordAction(db, {}, { what: `WhatsApp: ${m.peer.slice(-4)} se message`, trigger: "Client ne likha", rule: "Is client ka koi bill nahi", result: "Kuch nahi kiya" });
    await handleReply(db, io, { id: m.id, customerId: m.customerId, invoiceId: m.invoiceId, text: m.body, at: m.at });
    return;
  }
  if (m.kind !== "owner") return;

  const say = async (text: string) => {
    const r = await io.whatsapp.send({ to: m.peer, text: text.slice(0, 1500) });
    if (!r.ok) console.warn("[whatsapp] answer to the owner did not go out:", r.error.message);
  };
  const media = (m.media as Media[] | null)?.[0];
  let order = m.body;
  if (media) {
    try {
      const read = await readMedia(await fetchMedia(media.url), media.type);
      if (read.kind === "unreadable") return say("Ye saaf nahi padh paaye. Dobara bhejein ya likhkar batayein.");
      if (read.kind === "invoice") {
        const draft = await toDraft(read, media.type.startsWith("audio/") ? "voice" : "photo", now);
        await saveDraft(db, draft);
        return say(draftReady(draft) ? `${readBack(draft)} Bhej doon? (haan / nahi)` : `${readBack(draft)} Pehle Bahi mein theek karein: ${getEnv().BAHI_PUBLIC_URL}`);
      }
      order = read.transcript;
    } catch (e) {
      if (e instanceof MediaError) return say(e.message);
      throw e;
    }
  }

  // A yes in a chat can be typed by anyone holding the phone, so money is only approved with the signed-in link.
  const waiting = (await getApprovalStore().list()).filter((a) => a.status === "pending");
  if (waiting.length && /^(haan|han|ha|yes|y|ok|theek hai|approved?|approve (?:kar|karo|kar do|it)|manzoor|haa|haan (?:kar|bhej) do|bhej do)[.! ]*$/i.test(order.trim())) {
    return say(`${waiting[0]!.client}, ${formatINR(waiting[0]!.amountInr)} ki approval yahan likhne se nahi hoti. Jo link bheja hai use kholkar approve karein, ya Bahi mein: ${getEnv().BAHI_PUBLIC_URL}`);
  }

  const word = order.trim().toLowerCase().replace(/[.! ]+$/, "");
  const agreed = /^(haan|han|ha|yes|y|ok|theek hai|bhej do|haan bhej do|haa)$/.test(word);
  if (agreed || /^(nahi|nahin|no|n|mat bhejo|rehne do)$/.test(word)) {
    const open = await latestDraft(db);
    if (!open) return say("Abhi haan ya nahi ke liye kuch baaki nahi hai.");
    const d = open.payload as Draft;
    if (agreed && d.warning) return say(`${d.warning} Isliye Bahi mein kholkar hi bhejein: ${getEnv().BAHI_PUBLIC_URL}`);
    if (agreed && !draftReady(d)) return say(`Is draft mein client ya amount saaf nahi. Bahi mein theek karein: ${getEnv().BAHI_PUBLIC_URL}`);
    const r = await answerDecision(db, io, open.id, agreed ? { answer: "yes", draft: { clientId: d.clientId!, amountInr: d.amountInr!, description: d.description, dueOn: d.dueOn } } : { answer: "no" }, { role: "owner" }, now);
    return say(r.message);
  }

  // A run can wait minutes for an approval, longer than the job's lock, so the worker does not wait for it.
  void (async () => {
    const persister = createRunPersister();
    const r = await runAgent({ text: order, source: media ? "voice" : "text", by: "owner" }, { runId: newRunId(), integrations: io, db, onEvent: (e) => persister.add(e) });
    await persister.flush();
    await say(r.reply ?? "Ye kaam poora nahi hua. Activity mein dekhein.");
  })().catch((e: unknown) => console.error("[whatsapp] owner's order failed", e));
}
