import { shopRoute } from "@/lib/auth/session";
import { MediaError, readBack, readMedia, saveDraft, toDraft } from "@/lib/collect/drafts";
import { getEnv } from "@/lib/env";
import { tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

const MAX_BYTES = 8 * 1024 * 1024;

/** POST /api/drafts (form field "file") -> a bill photo or voice note becomes a draft. Nothing is sent. */
export const POST = shopRoute(async (request) => {
  if (getEnv().DEMO_PUBLIC) return Response.json({ error: "Public demo mein ye band hai." }, { status: 403 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 10_000) return Response.json({ error: "File 8 MB se chhoti honi chahiye." }, { status: 413 });
  const file = (await request.formData().catch(() => null))?.get("file");
  if (!(file instanceof File) || !file.size) return Response.json({ error: "File nahi mili." }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "File 8 MB se chhoti honi chahiye." }, { status: 413 });
  try {
    const read = await readMedia(new Uint8Array(await file.arrayBuffer()), file.type);
    if (read.kind !== "invoice") return Response.json({ error: "Isme invoice ki baat nahi mili. Saaf photo ya voice note bhejein." }, { status: 422 });
    const draft = await toDraft(read, file.type.startsWith("audio/") ? "voice" : "photo", new Date());
    await saveDraft(tenantDb(), draft);
    return Response.json({ message: readBack(draft) });
  } catch (e) {
    if (e instanceof MediaError) return Response.json({ error: e.message }, { status: 422 });
    console.error("[drafts] could not read the file", e);
    return Response.json({ error: "File abhi padh nahi paaye. Thodi der mein dobara koshish karein." }, { status: 502 });
  }
});
