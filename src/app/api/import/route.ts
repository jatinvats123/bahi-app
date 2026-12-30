import { z } from "zod";
import { shopRoute } from "@/lib/auth/session";
import { FileError, readTable } from "@/lib/books/file";
import { ImportRowSchema, MAX_ROWS, previewRows } from "@/lib/books/import";
import { saveImport } from "@/lib/books/save";
import { getEnv } from "@/lib/env";
import { syncPolicies } from "@/lib/guardrails/sync";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

const MAX_BYTES = 4 * 1024 * 1024;
const Save = z.object({ rows: z.array(ImportRowSchema).min(1).max(MAX_ROWS), remind: z.boolean().default(false) });

/**
 * POST /api/import: a file (form field "file") answers with a preview and saves nothing; JSON
 * { rows, remind } saves the rows the owner saw, checked again.
 */
export const POST = shopRoute(async (request) => {
  if (getEnv().DEMO_PUBLIC) return Response.json({ error: "Public demo mein ye band hai." }, { status: 403 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 10_000) return Response.json({ error: "File 4 MB se chhoti honi chahiye." }, { status: 413 });
  if (request.headers.get("content-type")?.startsWith("application/json")) {
    const body = Save.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ error: "Kuch jaankari sahi nahi hai." }, { status: 400 });
    const db = tenantDb();
    const n = await saveImport(db, body.data.rows, body.data);
    await syncPolicies(db);
    return Response.json({ ...n, message: `Added ${n.customers} customers and ${n.invoices} bills.${n.skipped ? ` ${n.skipped} were already here.` : ""}` });
  }
  const file = (await request.formData().catch(() => null))?.get("file");
  if (!(file instanceof File) || !file.size) return Response.json({ error: "File nahi mili." }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "File 4 MB se chhoti honi chahiye." }, { status: 413 });
  try {
    const preview = previewRows(await readTable(new Uint8Array(await file.arrayBuffer()), file.name));
    return Response.json(preview, { status: "error" in preview ? 422 : 200 });
  } catch (e) {
    if (e instanceof FileError) return Response.json({ error: e.message }, { status: 422 });
    throw e;
  }
});
