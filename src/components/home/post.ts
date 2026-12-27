/** One change by the person using Bahi. Resolves to the server's own words, good or bad, plus whatever else it sent. */
export async function post<T extends object = object>(path: string, body: unknown): Promise<{ ok: boolean; message: string } & Partial<T>> {
  try {
    const res = await fetch(path, body instanceof FormData ? { method: "POST", body } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const r = (await res.json().catch(() => null)) as ({ message?: string; error?: string } & Partial<T>) | null;
    // Signed out in another tab: a reload shows the sign-in page.
    if (res.status === 401) window.location.reload();
    return { ...(r as Partial<T>), ok: res.ok, message: r?.message ?? r?.error ?? "Server ne jawab nahi diya." };
  } catch {
    return { ok: false, message: "Server tak pahunch nahi paaye." } as { ok: boolean; message: string } & Partial<T>;
  }
}
