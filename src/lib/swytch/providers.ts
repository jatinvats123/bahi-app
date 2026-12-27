/**
 * Accounts a shop can connect. Pure data: the screens and the server both read it. PayPal is not here:
 * Swytchcode returns no sign-in settings for it on the Free plan (tried 27 Dec 2026).
 */
export const PROVIDERS = {
  razorpay: { name: "Razorpay", slug: "razorpay", library: "payment_links", how: "key" },
  gmail: { name: "Gmail", slug: "gmail", library: null, how: "oauth" },
  slack: { name: "Slack", slug: "slack", library: null, how: "oauth" },
} as const;
export type Provider = keyof typeof PROVIDERS;
export const PROVIDER_IDS = Object.keys(PROVIDERS) as [Provider, ...Provider[]];

/** Shops with connected accounts each Swytchcode plan allows (swytchcode.com/pricing, checked 27 Dec 2026). */
export const PLAN_SHOPS = { free: 10, pro: 1_000, business: 10_000 } as const;
