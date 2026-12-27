/** One owner action. Resolves to the server's own words, good or bad. */
export async function post(path: string, body: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(path, body instanceof FormData ? { method: "POST", body } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const r = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
    return { ok: res.ok, message: r?.message ?? r?.error ?? "Server ne jawab nahi diya." };
  } catch {
    return { ok: false, message: "Server tak pahunch nahi paaye." };
  }
}
