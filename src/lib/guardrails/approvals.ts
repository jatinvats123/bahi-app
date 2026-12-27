import "server-only";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { and, desc, eq, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db } from "../db/client";
import { approvals } from "../db/schema";
import { tenantId } from "../tenant";

/**
 * Bahi's approval desk. When the Swytchcode gate policy (invoice-approval-over-threshold)
 * holds a large invoice, the run creates an approval here and waits. The owner decides on
 * the dashboard (POST /api/approvals/:id) or with `npm run approve`; the run then re-issues
 * the call with an approval stamp that the policy lets through.
 *
 * Stored in the approvals table. A decision is one conditional UPDATE, so it can only be made once
 * even when two people press the button together. Waiters poll once a second and also wake up at
 * once for decisions made in their own process.
 */

export const APPROVAL_STATUSES = ["pending", "approved", "denied", "expired"] as const;
export type ApprovalRecordStatus = (typeof APPROVAL_STATUSES)[number];

export const ApprovalRecordSchema = z.object({
  id: z.string().regex(/^apr_[0-9a-z]{8,}$/),
  runId: z.string().nullable(),
  callId: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  via: z.enum(["bahi", "swytchcode"]),
  policyId: z.string(),
  tool: z.string(),
  client: z.string(),
  amountInr: z.number(),
  description: z.string(),
  channel: z.string(),
  explain: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  by: z.string().nullable(),
  /** Swytchcode HITL request id (APPROVAL_MODE=native). */
  swytchcodeRequestId: z.string().nullable().default(null),
  /** The invoice waiting on this decision. */
  invoiceId: z.string().nullable().default(null),
});
export type ApprovalRecord = z.infer<typeof ApprovalRecordSchema>;

const MAX_LISTED = 200;

export type NewApproval = Omit<ApprovalRecord, "id" | "status" | "createdAt" | "decidedAt" | "by" | "expiresAt" | "swytchcodeRequestId" | "invoiceId"> & {
  timeoutMs: number;
  swytchcodeRequestId?: string | null;
  invoiceId?: string | null;
};

export type DecideResult = { ok: true; record: ApprovalRecord } | { ok: false; reason: "not_found" | "already_decided" | "expired"; record?: ApprovalRecord };

export function newApprovalId(): string {
  return `apr_${randomBytes(6).toString("hex")}`;
}

export function createApprovalStore(database: Db | Promise<Db> | (() => Promise<Db>), now: () => Date = () => new Date()) {
  const bus = new EventEmitter();
  bus.setMaxListeners(100);
  const open = async () => (typeof database === "function" ? database() : database);

  const read = async (where: SQL | undefined): Promise<ApprovalRecord | null> => {
    const [row] = await (await open()).select().from(approvals).where(where);
    return row ? ApprovalRecordSchema.parse(row.record) : null;
  };

  /** pending -> next, once. Null when it was no longer pending. */
  async function settle(id: string, status: "approved" | "denied" | "expired", by: string | null): Promise<ApprovalRecord | null> {
    const db = await open();
    const current = await read(eq(approvals.id, id));
    if (!current) return null;
    const record: ApprovalRecord = { ...current, status, by, decidedAt: now().toISOString() };
    const hit = await db.update(approvals).set({ status, record }).where(and(eq(approvals.id, id), eq(approvals.status, "pending"))).returning({ id: approvals.id });
    if (!hit.length) return null;
    bus.emit(id, record);
    return record;
  }

  /** Pending approvals past their deadline become expired (on every read), for every shop. */
  async function expireOverdue(): Promise<void> {
    const db = await open();
    const late = await db.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.status, "pending"), lte(approvals.expiresAt, now())));
    for (const a of late) await settle(a.id, "expired", null);
  }

  const store = {
    async create(input: NewApproval): Promise<ApprovalRecord> {
      const t = now();
      const { timeoutMs, ...rest } = input;
      const record = ApprovalRecordSchema.parse({
        ...rest,
        id: newApprovalId(),
        status: "pending",
        createdAt: t.toISOString(),
        expiresAt: new Date(t.getTime() + timeoutMs).toISOString(),
        decidedAt: null,
        by: null,
      });
      const db = await open();
      await db.insert(approvals).values({ id: record.id, workspace: tenantId(), status: "pending", createdAt: t, expiresAt: new Date(record.expiresAt), record });
      return record;
    },

    /** The stored record as it is, without expiring anything. Another shop's id finds nothing. */
    peek: (id: string): Promise<ApprovalRecord | null> => read(and(eq(approvals.id, id), eq(approvals.workspace, tenantId()))),

    /** The current shop's approvals. */
    async list(): Promise<ApprovalRecord[]> {
      await expireOverdue();
      const rows = await (await open()).select().from(approvals).where(eq(approvals.workspace, tenantId())).orderBy(desc(approvals.createdAt)).limit(MAX_LISTED);
      return rows.map((r) => ApprovalRecordSchema.parse(r.record));
    },

    expireOverdue,

    async get(id: string): Promise<ApprovalRecord | null> {
      await expireOverdue();
      return store.peek(id);
    },

    async decide(id: string, decision: "approved" | "denied", by: string): Promise<DecideResult> {
      const before = await store.get(id);
      if (!before) return { ok: false, reason: "not_found" };
      const record = before.status === "pending" ? await settle(id, decision, by) : null;
      if (record) return { ok: true, record };
      const after = (await store.peek(id)) ?? before;
      return { ok: false, reason: after.status === "expired" ? "expired" : "already_decided", record: after };
    },

    /** Mark a pending approval expired now (the run gave up waiting). */
    async expire(id: string): Promise<ApprovalRecord | null> {
      if (!(await store.peek(id))) return null;
      return (await settle(id, "expired", null)) ?? store.peek(id);
    },

    /**
     * Wait until the approval is decided or expires. onTick fires every tickMs (heartbeats).
     * An aborted signal expires the approval (the run was stopped).
     */
    async waitForDecision(id: string, opts: { signal?: AbortSignal; pollMs?: number; tickMs?: number; onTick?: (waitedSec: number) => void } = {}): Promise<ApprovalRecord | null> {
      const started = Date.now();
      const pollMs = opts.pollMs ?? 1_000;
      const tickMs = opts.tickMs ?? 10_000;
      let lastTick = started;
      return new Promise<ApprovalRecord | null>((resolve) => {
        let finished = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const finish = (r: ApprovalRecord | null) => {
          if (finished) return;
          finished = true;
          if (timer) clearTimeout(timer);
          bus.off(id, onBus);
          opts.signal?.removeEventListener("abort", onAbort);
          resolve(r);
        };
        const onBus = (r: ApprovalRecord) => {
          if (r.status !== "pending") finish(r);
        };
        const onAbort = () => void store.expire(id).then(finish, () => finish(null));
        bus.on(id, onBus);
        if (opts.signal?.aborted) return onAbort();
        opts.signal?.addEventListener("abort", onAbort, { once: true });
        const poll = async () => {
          if (finished) return;
          const r = await store.get(id).catch(() => null);
          if (!r) return finish(null);
          if (r.status !== "pending") return finish(r);
          if (Date.now() - lastTick >= tickMs) {
            lastTick = Date.now();
            opts.onTick?.((Date.now() - started) / 1000);
          }
          timer = setTimeout(() => void poll(), pollMs);
        };
        void poll();
      });
    },
  };
  return store;
}

export type ApprovalStore = ReturnType<typeof createApprovalStore>;

const GLOBAL_KEY = Symbol.for("bahi.approvalStore");
type WithStore = typeof globalThis & { [GLOBAL_KEY]?: ApprovalStore };

/** The app's approval store (one per process, survives dev reloads). */
export function getApprovalStore(): ApprovalStore {
  const g = globalThis as WithStore;
  g[GLOBAL_KEY] ??= createApprovalStore(getDb);
  return g[GLOBAL_KEY];
}
