import "server-only";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getEnv } from "../env";

/**
 * The app secret signs sessions and encrypts webhook secrets. AUTH_SECRET when set; otherwise one is
 * made once and kept in data/auth-secret (on the volume in Docker). Losing it signs everyone out.
 */
const KEY = Symbol.for("bahi.mockSecret");
type WithSecret = typeof globalThis & { [KEY]?: string };
let cached: string | undefined;

export function appSecret(): string {
  if (cached) return cached;
  const env = getEnv();
  if (env.AUTH_SECRET) return (cached = env.AUTH_SECRET);
  // Next loads this module once per route, and they must all sign with the same made-up secret.
  if (env.SWYTCH_MODE === "mock") return (cached = (globalThis as WithSecret)[KEY] ??= randomBytes(32).toString("base64url"));
  const file = path.join(process.cwd(), "data", "auth-secret");
  try {
    cached = readFileSync(file, "utf8").trim();
  } catch {
    mkdirSync(path.dirname(file), { recursive: true });
    try {
      writeFileSync(file, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
    } catch {
      // Another process made it at the same moment.
    }
    cached = readFileSync(file, "utf8").trim();
  }
  if (cached.length < 32) throw new Error("data/auth-secret is too short. Delete it to make a new one.");
  return cached;
}

export function keyedHash(text: string): string {
  return createHmac("sha256", appSecret()).update(text).digest("hex");
}

const key = () => Buffer.from(hkdfSync("sha256", appSecret(), "", "bahi-seal-v1", 32));

/** `about` ties the value to its owner: a sealed secret copied to another shop's row does not open. */
export function seal(text: string, about: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(about));
  return Buffer.concat([iv, c.update(text, "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
}

export function open(sealed: string, about: string): string | null {
  try {
    const b = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12)).setAAD(Buffer.from(about)).setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
