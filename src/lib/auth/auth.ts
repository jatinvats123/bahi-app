import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "../db/client";
import * as schema from "../db/schema";
import { getEnv } from "../env";
import { appSecret } from "./secret";

/** Sign-in with Better Auth: email and password, sessions in Postgres. Shops and roles are Bahi's own tables. */

async function create() {
  const env = getEnv();
  const https = env.BAHI_PUBLIC_URL.startsWith("https://");
  return betterAuth({
    appName: "Bahi",
    secret: appSecret(),
    database: drizzleAdapter(await getDb(), { provider: "pg", schema }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
    session: { expiresIn: 30 * 86_400, updateAge: 86_400 },
    // The public address, and this computer or the local network while developing.
    baseURL: { allowedHosts: [new URL(env.BAHI_PUBLIC_URL).host, "localhost:*", "127.0.0.1:*", "192.168.*", "10.*"], fallback: env.BAHI_PUBLIC_URL },
    trustedOrigins: [new URL(env.BAHI_PUBLIC_URL).origin],
    advanced: { useSecureCookies: https, ipAddress: { ipAddressHeaders: ["x-forwarded-for"] } },
    telemetry: { enabled: false },
    plugins: [nextCookies()],
  });
}

const KEY = Symbol.for("bahi.auth");
type WithAuth = typeof globalThis & { [KEY]?: ReturnType<typeof create> };

export function getAuth(): ReturnType<typeof create> {
  const g = globalThis as WithAuth;
  g[KEY] ??= create().catch((e: unknown) => {
    g[KEY] = undefined;
    throw e;
  });
  return g[KEY];
}
