import { shopRoute } from "@/lib/auth/session";
import { customersCsv, invoicesCsv, tallyXml } from "@/lib/books/export";
import { istDateKey } from "@/lib/format";
import { listClients } from "@/lib/store/customers";
import { listInvoices } from "@/lib/store/invoices";
import { currentShop, tenantDb } from "@/lib/tenant";

export const runtime = "nodejs";

/** GET /api/export?kind=invoices|customers|tally -> this shop's books as a file. */
export const GET = shopRoute(async (request) => {
  const kind = new URL(request.url).searchParams.get("kind");
  const day = istDateKey(new Date());
  const file = (body: string, type: string, name: string) => new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
  if (kind === "customers") return file(customersCsv(await listClients()), "text/csv", `bahi-customers-${day}.csv`);
  const all = await listInvoices(tenantDb(), { limit: 10_000 });
  if (kind === "invoices") return file(invoicesCsv(all), "text/csv", `bahi-invoices-${day}.csv`);
  if (kind === "tally") return file(tallyXml(currentShop().name, all), "application/xml", `bahi-tally-${day}.xml`);
  return Response.json({ error: "kind" }, { status: 400 });
});
