import "server-only";
import { createServer, type Server } from "node:http";
import { TOKEN_RE, webhookSecret } from "./parse";

/**
 * Telegram wants the bot token inside the address (/bot<token>/sendMessage), and Swytchcode writes
 * addresses to its audit log (tested 28 Dec 2026). So Swytchcode keeps the token encrypted and sends
 * it as a header, which it never logs, and this relay moves it into the address. It listens on this
 * machine only, knows four methods, and keeps and logs nothing.
 */

export const RELAY_PORT = 8788;
const METHODS: ReadonlySet<string> = new Set(["sendMessage", "setWebhook", "getFile", "getMe"]);
const MAX_BYTES = 64 * 1024;

export async function relay(req: { method: string; url: string; authorization?: string; body: string }, send: typeof fetch = fetch): Promise<{ status: number; body: string }> {
  const no = (status: number, description: string) => ({ status, body: JSON.stringify({ ok: false, error_code: status, description }) });
  const u = new URL(req.url, "http://relay");
  const name = u.pathname.slice(1);
  const token = /^Bearer (.+)$/.exec(req.authorization ?? "")?.[1] ?? "";
  if (!METHODS.has(name)) return no(404, "Unknown method");
  if (!TOKEN_RE.test(token)) return no(401, "No bot token");
  let body = req.body;
  // The webhook secret stays out of the audit log too.
  if (name === "setWebhook") body = JSON.stringify({ ...(JSON.parse(body) as object), secret_token: webhookSecret(token) });
  try {
    const res = await send(`https://api.telegram.org/bot${token}/${name}${u.search}`, { method: req.method, ...(req.method === "POST" ? { body, headers: { "content-type": "application/json" } } : {}), signal: AbortSignal.timeout(15_000), redirect: "error" });
    return { status: res.status, body: (await res.text()).replaceAll(token, "[token]") };
  } catch {
    // The error text can hold the address, so it is not passed on.
    return no(502, "Telegram did not answer");
  }
}

const KEY = Symbol.for("bahi.telegramRelay");
type WithRelay = typeof globalThis & { [KEY]?: Server };

export function startRelay(): void {
  const g = globalThis as WithRelay;
  if (g[KEY]) return;
  g[KEY] = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (d: string) => {
      body += d;
      if (body.length > MAX_BYTES) req.destroy();
    });
    req.on("end", () => {
      void relay({ method: req.method ?? "GET", url: req.url ?? "/", authorization: req.headers.authorization, body })
        .catch(() => ({ status: 400, body: '{"ok":false,"description":"Bad request"}' }))
        .then((r) => res.writeHead(r.status, { "content-type": "application/json" }).end(r.body));
    });
  })
    .on("error", (e: NodeJS.ErrnoException) => console.error("[telegram] relay did not start:", e.code ?? "unknown"))
    .listen(RELAY_PORT, "127.0.0.1");
}
