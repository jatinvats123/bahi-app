/** What a customer's reply can mean. */
export const REPLY_LABELS = ["paid_claim", "promise", "dispute", "needs_time", "angry", "other"] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

export interface ReplyClassifier {
  /** Saved with every reply, so models can be compared. */
  name: string;
  /** `by` names who answered when that is not this classifier (a fallback). */
  classify(text: string): Promise<{ label: ReplyLabel; confidence: number; by?: string }>;
}
