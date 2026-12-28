import "server-only";
import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { corrections, modelSlots, replyModels, type ReplyRow } from "../db/schema";
import { listClients } from "../store/customers";
import { getSettings } from "../store/settings";
import { currentShop, tenantId } from "../tenant";
import { anonymise } from "./anonymise";
import type { ReplyLabel } from "./labels";
import { load, type LocalModel, type Weights } from "./local-model";

/**
 * What Bahi learns from an owner's correction, and which trained model is in use.
 * first: asked before the language model. backup: answers when no language model does, instead of the
 * fixed rules. Models belong to the install, not to one shop: they are trained on replies without
 * names, numbers or amounts, from shops that agreed.
 */

/** Keep a correction for training, only with consent and only without its private parts. */
export async function saveCorrection(db: Db, reply: ReplyRow, label: ReplyLabel): Promise<void> {
  if (!(await getSettings(db)).trainingConsentAt) return;
  const names = [currentShop().name, ...(await listClients(db)).flatMap((c) => [c.name, c.contact, ...c.aliases])];
  const row = { text: anonymise(reply.text, names), label, readAs: reply.label };
  await db.insert(corrections).values({ replyId: `${tenantId()}:${reply.id}`, workspace: tenantId(), ...row }).onConflictDoUpdate({ target: corrections.replyId, set: row });
}

/** The owner took the consent back: what was kept goes too. */
export async function forgetCorrections(db: Db): Promise<number> {
  return (await db.delete(corrections).where(eq(corrections.workspace, tenantId())).returning({ id: corrections.replyId })).length;
}

export type Slot = "first" | "backup";
export const SLOTS: readonly Slot[] = ["first", "backup"];

export async function setSlot(db: Db, slot: Slot, active: string | null): Promise<void> {
  const [now] = await db.select().from(modelSlots).where(eq(modelSlots.slot, slot));
  const set = { active, previous: now?.active ?? null, changedAt: new Date() };
  await db.insert(modelSlots).values({ slot, ...set }).onConflictDoUpdate({ target: modelSlots.slot, set });
  cache.clear();
}

/** One step back, and pressing again goes forward again. */
export async function rollBack(db: Db, slot: Slot): Promise<boolean> {
  const [now] = await db.select().from(modelSlots).where(eq(modelSlots.slot, slot));
  if (!now || (now.active === null && now.previous === null)) return false;
  await setSlot(db, slot, now.previous);
  return true;
}

export interface SlotView {
  slot: Slot;
  active: { id: string; at: string; accuracy: number; disputeAccuracy: number; corrections: number } | null;
  canRollBack: boolean;
}
export async function slotViews(db: Db): Promise<SlotView[]> {
  const slots = await db.select().from(modelSlots);
  const models = await db.select({ id: replyModels.id, at: replyModels.createdAt, accuracy: replyModels.accuracy, disputeAccuracy: replyModels.disputeAccuracy, corrections: replyModels.corrections }).from(replyModels).orderBy(desc(replyModels.createdAt));
  return SLOTS.map((slot) => {
    const s = slots.find((x) => x.slot === slot);
    const m = models.find((x) => x.id === s?.active);
    return { slot, active: m ? { ...m, at: m.at.toISOString() } : null, canRollBack: Boolean(s && (s.active || s.previous)) };
  });
}

/** Reading the slot on every reply would be wasteful; a switch shows up within a minute in every process. */
const cache = new Map<Slot, { until: number; id: string | null; ask: LocalModel | null }>();

export async function activeModel(db: Db, slot: Slot): Promise<{ id: string; ask: LocalModel } | null> {
  let hit = cache.get(slot);
  if (!hit || hit.until < Date.now()) {
    const [s] = await db.select({ id: replyModels.id, weights: replyModels.weights }).from(modelSlots).innerJoin(replyModels, eq(replyModels.id, modelSlots.active)).where(eq(modelSlots.slot, slot));
    hit = { until: Date.now() + 60_000, id: s?.id ?? null, ask: s ? load(s.weights as Weights) : null };
    cache.set(slot, hit);
  }
  return hit.id && hit.ask ? { id: hit.id, ask: hit.ask } : null;
}
