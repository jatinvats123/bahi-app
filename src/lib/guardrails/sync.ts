import "server-only";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "../db/client";
import { getEnv } from "../env";
import { runCliText, resolveSwytchcodeBinary } from "../swytch/transport";
import { guardrailConfig } from "./config";
import { buildPoliciesFile } from "./policies";

/**
 * policies.json is generated from the shops, their limits and their customers, so it is written
 * again whenever one of those changes. A file the kernel would reject stops every call for every
 * shop, so a new file is validated and the old one is put back when it fails.
 */
export function policiesPath(): string {
  return path.join(/*turbopackIgnore: true*/ getEnv().SWYTCHCODE_PROJECT_DIR ?? process.cwd(), ".swytchcode", "integrations", "policies.json");
}

async function put(text: string): Promise<void> {
  // Renamed into place: a call that reads the file meanwhile sees the old or the new one, never half.
  const tmp = `${policiesPath()}.${process.pid}.tmp`;
  await writeFile(tmp, text, "utf8");
  await rename(tmp, policiesPath());
}

let queue: Promise<unknown> = Promise.resolve();

export function syncPolicies(db: Db): Promise<void> {
  const next = queue.then(() => sync(db));
  queue = next.catch(() => undefined);
  return next;
}

async function sync(db: Db): Promise<void> {
  const env = getEnv();
  if (env.SWYTCH_MODE === "mock") return;
  const want = `${JSON.stringify(buildPoliciesFile(await guardrailConfig(db)), null, 2)}\n`;
  const before = await readFile(policiesPath(), "utf8").catch(() => null);
  if (before === want) return;
  await put(want);
  const dir = env.SWYTCHCODE_PROJECT_DIR ?? process.cwd();
  const check = await runCliText({ bin: resolveSwytchcodeBinary(process.env, dir), args: ["policy", "validate"], cwd: dir, timeoutMs: 30_000 });
  if (check.code === 0) return;
  if (before !== null) await put(before);
  throw new Error(`policies.json was not accepted, so the old rules stay: ${(check.stdout + check.stderr + (check.error ?? "")).trim().slice(0, 400)}`);
}

/** Swytchcode reads a provider's address from manifest.json, so NIYAM_URL is written there. */
export async function syncNiyam(): Promise<void> {
  const url = getEnv().NIYAM_URL?.replace(/\/$/, "");
  if (!url) return;
  const file = path.join(path.dirname(policiesPath()), "manifest.json");
  const manifest = JSON.parse(await readFile(file, "utf8")) as Record<string, { production_endpoint?: string; sandbox_endpoint?: string }>;
  const niyam = manifest["Niyam.circulars@1.0.0"];
  if (!niyam || niyam.production_endpoint === url) return;
  Object.assign(niyam, { production_endpoint: url, sandbox_endpoint: url });
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}
