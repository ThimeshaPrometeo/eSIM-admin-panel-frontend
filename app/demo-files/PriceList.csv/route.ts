import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { IS_DEMO } from "@/lib/api/mode";

/**
 * Demo mode only: the reference supplier price list (docs/reference/PriceList.csv),
 * which the demo "Import price list (CSV)" uses when no file is chosen. Its
 * prices are already in the demo bundle; with the backend this route is 404.
 */
export async function GET() {
  if (!IS_DEMO) return new Response("Not found", { status: 404 });
  const csv = await readFile(join(process.cwd(), "docs/reference/PriceList.csv"), "utf8");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store" } });
}
