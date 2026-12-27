import "server-only";
import { z } from "zod";
import { getEnv } from "../env";
import { liveCall } from "../integrations/live-call";
import type { CallCtx } from "../integrations/types";

/**
 * GST rule lookup through Niyam (github.com/jatinvats123/niyam), which answers from all 272 official
 * CBIC GST circulars. A plain search through Swytchcode (niyam.circular.search), so it is logged like
 * every other call. Niyam needs no LLM key; Bahi's own model writes the answer from the passages.
 */

const PassageSchema = z.object({ circular: z.string(), date: z.string(), subject: z.string(), pages: z.string(), text: z.string() });
export type GstPassage = z.infer<typeof PassageSchema>;

export interface GstLookup {
  search(question: string, k: number, ctx?: CallCtx): Promise<GstPassage[]>;
}

/** Null when NIYAM_URL is not set or in mock mode: check_gst_rules then says it cannot confirm the rule. */
export function niyamFromEnv(): GstLookup | null {
  const env = getEnv();
  if (!env.NIYAM_URL || env.SWYTCH_MODE === "mock") return null;
  return {
    async search(question, k, ctx) {
      // Niyam takes at most 500 characters. Its first call loads the search model, which takes a few seconds.
      const r = await liveCall("niyamSearch", { params: { q: question.slice(0, 500), k } }, z.array(PassageSchema), { ctx, summary: question.slice(0, 120), what: "Niyam search" });
      if (!r.ok) throw new Error(r.error.message);
      return r.value;
    },
  };
}
