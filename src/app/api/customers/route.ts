import { z } from "zod";
import { shopRoute } from "@/lib/auth/session";
import { toPhone } from "@/lib/books/import";
import { syncPolicies } from "@/lib/guardrails/sync";
import { shopWrite } from "@/lib/owner-api";
import { addClient, listClients, updateClient } from "@/lib/store/customers";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** GET /api/customers -> this shop's customers. */
export const GET = shopRoute(async () => Response.json({ customers: await listClients() }, { headers: { "cache-control": "no-store" } }));

const Body = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(2).max(120),
  contact: z.string().trim().max(120).default(""),
  email: z.email().or(z.literal("")).default(""),
  phone: z
    .string()
    .trim()
    .default("")
    .refine((p) => !p || toPhone(p) !== null),
  city: z.string().trim().max(80).default(""),
});

/** POST /api/customers -> add a customer, or change one when `id` is given. The Swytchcode allowlist follows at once. */
export const POST = shopWrite(Body, async ({ id, phone, ...c }) => {
  const db = tenantDb();
  const input = { ...c, phone: phone ? (toPhone(phone) ?? undefined) : undefined };
  const customer = id ? await updateClient(db, id, input).then((ok) => (ok ? id : null)) : (await addClient(db, input)).id;
  if (!customer) return { ok: false, message: "Ye customer nahi mila." };
  await syncPolicies(db);
  return { ok: true, message: id ? "Badal diya." : `${c.name} jod diya.`, id: customer };
});
