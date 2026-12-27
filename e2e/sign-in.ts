import { mkdirSync, writeFileSync } from "node:fs";
import { request, type FullConfig } from "@playwright/test";

/** Mock mode has a sample shop anyone may open; its session is reused by all tests. */
export default async function signIn(config: FullConfig) {
  const { baseURL } = config.projects[0]!.use;
  const api = await request.newContext({ baseURL });
  const r = await api.post("/api/demo/session", { headers: { origin: baseURL! } });
  if (!r.ok()) throw new Error(`sample sign-in failed: ${r.status()} ${await r.text()}`);
  mkdirSync("test-results", { recursive: true });
  // The tests read the Hinglish texts, which are the keys in the code. english.spec.ts covers the default.
  const state = await api.storageState();
  state.cookies.push({ name: "bahi-lang", value: "hinglish", domain: new URL(baseURL!).hostname, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" });
  writeFileSync("test-results/.session.json", JSON.stringify(state));
  await api.dispose();
}
