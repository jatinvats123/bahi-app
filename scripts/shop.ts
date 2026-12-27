/**
 * For whoever runs this Bahi. Run it on the server (in Docker: docker compose exec bahi npm run shop -- ...).
 *
 * npm run shop -- claim <email>     give the first shop (the books from before accounts) to a signed-up person
 * npm run shop -- password <email>  set a new random password and sign that person out everywhere
 * npm run shop -- refresh           ask Swytchcode what each shop has connected
 *
 * The embedded database allows one process only: without DATABASE_URL, stop Bahi first.
 */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { loadLocalEnv, table } from "./lib/env";

loadLocalEnv();

async function main() {
  const [what, email] = process.argv.slice(2);
  const { getDb } = await import("../src/lib/db/client");
  const { account, invoices, members, session, user } = await import("../src/lib/db/schema");
  const { asTenant, FIRST_SHOP } = await import("../src/lib/tenant");
  const db = await getDb();
  const person = email ? (await db.select().from(user).where(eq(user.email, email.toLowerCase())))[0] : undefined;
  if ((what === "claim" || what === "password") && !person) throw new Error(`Nobody has signed up with ${email ?? "that email"} yet.`);

  if (what === "claim") {
    const { createFirstShop } = await import("../src/lib/db/first-shop");
    const { syncPolicies } = await import("../src/lib/guardrails/sync");
    const [now] = await db.select().from(members).where(eq(members.userId, person!.id));
    if (now && now.shopId !== FIRST_SHOP) {
      const [used] = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.workspace, now.shopId)).limit(1);
      if (used) throw new Error("This person already runs a shop with bills in it. Use another account.");
    }
    await createFirstShop(db);
    await db.insert(members).values({ userId: person!.id, shopId: FIRST_SHOP, role: "owner" }).onConflictDoUpdate({ target: members.userId, set: { shopId: FIRST_SHOP, role: "owner" } });
    await syncPolicies(db);
    console.log(`${person!.name} is now the owner of the first shop.`);
  } else if (what === "password") {
    const { getAuth } = await import("../src/lib/auth/auth");
    const next = randomBytes(9).toString("base64url");
    const { password } = await (await getAuth()).$context;
    await db.update(account).set({ password: await password.hash(next) }).where(eq(account.userId, person!.id));
    await db.delete(session).where(eq(session.userId, person!.id));
    console.log(`New password for ${person!.email}: ${next}`);
  } else if (what === "refresh") {
    const { allShopIds } = await import("../src/lib/store/shops");
    const { refreshConnections } = await import("../src/lib/swytch/connect");
    const rows = [["shop", "connected"]];
    for (const id of await allShopIds(db)) rows.push([id, await asTenant(id, async () => [...(await refreshConnections())].filter(([, s]) => s === "connected").map(([p]) => p).join(", ") || "nothing", db)]);
    console.log(table(rows));
  } else throw new Error("Use: npm run shop -- claim <email> | password <email> | refresh");
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
