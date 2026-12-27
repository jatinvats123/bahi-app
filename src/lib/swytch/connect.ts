import "server-only";
import { getIntegrations } from "../integrations";
import { getEnv } from "../env";
import { connectionMap, setConnection, type ConnectionStatus } from "../store/connections";
import { tenantId } from "../tenant";
import { classifyCliFailure, PLAN_FULL, type ExecError } from "./errors";
import { swytchcodeText } from "./runtime";
import type { Provider } from "./providers";
import { PROVIDERS } from "./providers";

/**
 * Connect a shop's own accounts through Swytchcode (docs: guides/multi-tenant). These are the CLI
 * twins of the SDK's connect(), saveKey() and disconnect(), run without blocking the server.
 * The shop id always comes from the server session. A key goes to the CLI on stdin, is kept
 * encrypted by Swytchcode on this server, and is never stored or logged by Bahi.
 */

export type ConnectResult = { ok: true; url?: string; connected: boolean } | { ok: false; message: string; planLimit?: boolean };

const mock = () => getEnv().SWYTCH_MODE === "mock";

function target(p: Provider): string[] {
  const { slug, library } = PROVIDERS[p];
  return [slug, ...(library ? ["--library", library] : []), "--tenant", tenantId()];
}

function problem(p: Provider, e: ExecError): ConnectResult {
  console.error(`[connect] ${p} failed`, e.category ?? e.kind, e.message);
  if (e.category === "plan_limit") return { ok: false, message: PLAN_FULL, planLimit: true };
  if (e.category === "setup_required") return { ok: false, message: `${PROVIDERS[p].name} is Bahi par abhi chalu nahi hai. Bahi chalane wale se kahein.` };
  return { ok: false, message: `${PROVIDERS[p].name} connect nahi hua. Thodi der baad dobara koshish karein.` };
}

async function swy(args: string[], stdin?: string): Promise<{ ok: true; out: string } | { ok: false; error: ExecError }> {
  const r = await swytchcodeText(args, 30_000, stdin);
  if (r.code === 0) return { ok: true, out: r.stdout };
  return { ok: false, error: classifyCliFailure({ exitCode: r.code, stdout: r.stdout, stderr: r.stderr || (r.error ?? "") }) };
}

/** A one-time sign-in link (OAuth). It works once and for 10 minutes, so it is made on each click. */
export async function connectLink(p: Provider): Promise<ConnectResult> {
  if (mock()) {
    await setConnection(p, "connected");
    return { ok: true, connected: true };
  }
  const r = await swy(["auth", "connect", ...target(p), "--json"]);
  if (!r.ok) return problem(p, r.error);
  let url: unknown;
  try {
    url = (JSON.parse(r.out.trim().split("\n").at(-1) ?? "") as { authorization_url?: unknown }).authorization_url;
  } catch {
    url = null;
  }
  if (typeof url !== "string" || !url.startsWith("https://")) return problem(p, { kind: "unknown", message: "no sign-in link came back" });
  await setConnection(p, "pending");
  return { ok: true, url, connected: false };
}

/** Save the shop's own API key and try it once, so a typo shows now and not on the first invoice. */
export async function saveKey(p: Provider, key: { id: string; secret: string }): Promise<ConnectResult> {
  if (!mock()) {
    const r = await swy(["auth", "connect", ...target(p), "--json"], `${key.id}\n${key.secret}\n`);
    if (!r.ok) return problem(p, r.error);
  }
  await setConnection(p, "connected");
  if (p === "razorpay") {
    const works = await getIntegrations().razorpay.findLink("bahi-key-check");
    if (!works.ok && (works.error.kind === "auth" || works.error.httpStatus === 401)) {
      await disconnect(p);
      return { ok: false, message: "Razorpay ne ye key nahi maani. Key ID aur secret dobara dekhkar daalein." };
    }
  }
  return { ok: true, connected: true };
}

export async function disconnect(p: Provider): Promise<ConnectResult> {
  if (!mock()) {
    const { slug } = PROVIDERS[p];
    const r = await swy(["auth", "disconnect", slug, "--tenant", tenantId()]);
    if (!r.ok && !/no connected account/i.test(r.error.message)) return problem(p, r.error);
  }
  await setConnection(p, "none");
  return { ok: true, connected: false };
}

/** Lines of `swy auth status --tenant <id>`: "razorpay/payment_links basic_auth - local". */
export function parseStatus(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([a-z][\w-]*)(?:\/[\w-]+)?\s+\S+\s+\S+\s+(.+)$/i.exec(line.trim());
    if (m && m[1] !== "PROVIDER" && m[1] !== "End") out.set(m[1]!.toLowerCase(), !/pending|expired|failed|error|revoked/i.test(m[2]!));
  }
  return out;
}

/** Ask Swytchcode what is really connected and bring our copy in line. */
export async function refreshConnections(): Promise<Map<string, ConnectionStatus>> {
  if (!mock()) {
    const r = await swy(["auth", "status", "--tenant", tenantId()]);
    if (r.ok) {
      const real = parseStatus(r.out);
      const known = await connectionMap();
      for (const [p, { slug }] of Object.entries(PROVIDERS)) {
        const now: ConnectionStatus = real.get(slug) ? "connected" : known.get(p) === "pending" ? "pending" : "none";
        if (now !== (known.get(p) ?? "none")) await setConnection(p, now);
      }
    }
  }
  return connectionMap();
}
