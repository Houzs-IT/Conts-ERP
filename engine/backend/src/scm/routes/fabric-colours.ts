import { Hono } from "hono";
import { supabaseAuth } from "../middleware/auth";
import { activeCompanyId, scopeToCompany } from "../lib/companyScope";
import { escapeForOr } from "../lib/postgrest-search";
import { paginateAll } from "../lib/paginate-all";
import { loadProductAndModel } from "../lib/allowed-options-check";
import { fabricAllowedByPool } from "../shared/fabric-pool";
import { variantCategoryOf } from "../lib/renovation-flow-rules";
import type { Env, Variables } from "../env";

export const fabricColours = new Hono<{ Bindings: Env; Variables: Variables }>();

export const retiredByCode = (
  rows: readonly Record<string, unknown>[],
  codeField: string,
  activeField: string,
): Set<string> => {
  const seen = new Set<string>();
  const live = new Set<string>();
  for (const r of rows) {
    const code = String(r[codeField] ?? "").trim();
    if (!code) continue;
    seen.add(code);
    if (r[activeField] === true) live.add(code);
  }
  for (const code of live) seen.delete(code);
  return seen;
};

export const retiredSeriesSet = (
  rows: readonly { id?: unknown; active?: unknown }[],
): Set<string> => retiredByCode(rows as readonly Record<string, unknown>[], "id", "active");

const text = (v: unknown): string => (typeof v === "string" ? v : "");

export function coloursOnOffer<T extends Record<string, unknown>>(
  rows: readonly T[],
  rules: {
    retiredSeries: ReadonlySet<string>;
    retiredCodes: ReadonlySet<string>;
    pool: readonly string[] | null;
  },
  cap: number | null,
): T[] {
  const kept = rows
    .filter((r) => !seriesIsRetired(rules.retiredSeries, r.fabricId ?? r.fabric_id))
    .filter((r) => !seriesIsRetired(rules.retiredCodes, r.colourId ?? r.colour_id))
    .filter((r) => {
      const colour = text(r.colourId ?? r.colour_id);
      const series = text(r.fabricId ?? r.fabric_id);
      return fabricAllowedByPool(rules.pool, colour || null, series || null);
    });
  return cap == null ? kept : kept.slice(0, cap);
}

export const OFFER_SCAN_ROWS = 1000;

const FABRIC_USE_COLUMN_BY_CATEGORY: Readonly<Record<string, string>> = {
  SOFA: "is_for_sofa",
  ACCESSORY: "is_for_sofa",
  BEDFRAME: "is_for_bedframe",
  CURTAIN: "is_for_curtain",
};

export const fabricUseColumnFor = (category: string | null, subCategory: string | null): string | null =>
  FABRIC_USE_COLUMN_BY_CATEGORY[String(variantCategoryOf(category, subCategory) ?? "").toUpperCase()] ?? null;

export const seriesIsRetired =(retired: ReadonlySet<string>, series: unknown): boolean => {
  const s = String(series ?? "").trim();
  return s !== "" && retired.has(s);
};

fabricColours.use("*", supabaseAuth);

fabricColours.get("/", async (c) => {
  const supabase = c.get("supabase");
  const rawQ = (c.req.query("q") ?? "").trim();
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 200);
  const itemCode = (c.req.query("itemCode") ?? "").trim();
  const colourRead = (from: number, to: number) => {
    let q = supabase
      .from("fabric_colours")
      .select("fabric_id, colour_id, label, swatch_hex, active, sort_order")
      .eq("active", true)
      .order("sort_order", { ascending: true })
      .order("fabric_id", { ascending: true })
      .order("colour_id", { ascending: true });
    q = scopeToCompany(q, c);
    if (rawQ) {
      const s = escapeForOr(rawQ);
      if (s) q = q.or(`colour_id.ilike.%${s}%,label.ilike.%${s}%`);
    }
    return q.range(from, to);
  };
  const { data, error } = rawQ ? await colourRead(0, OFFER_SCAN_ROWS - 1) : await paginateAll(colourRead);
  if (error) {
    if (/relation .* does not exist/i.test(error.message)) return c.json({ colours: [] });
    return c.json({ error: "load_failed", reason: error.message }, 500);
  }

  let retiredCodes = new Set<string>();
  let activeTrackingRows: Record<string, unknown>[] = [];
  {
    const { data: trkRows, error: trkErr } = await paginateAll((from, to) =>
      scopeToCompany(supabase.from("fabric_trackings")
        .select("id, fabric_code, is_active, is_for_sofa, is_for_bedframe, is_for_curtain"), c).order("id").range(from, to));
    if (!trkErr) {
      retiredCodes = retiredByCode(trkRows ?? [], "fabric_code", "is_active");
      activeTrackingRows = (trkRows ?? []).filter((row) => row.is_active === true);
    }
  }

  let retiredSeries = new Set<string>();
  {
    let lib = supabase.from("fabric_library").select("id, active");
    lib = scopeToCompany(lib, c);
    const { data: libRows, error: libErr } = await lib;
    if (!libErr) retiredSeries = retiredSeriesSet(libRows ?? []);
  }

  let pool: readonly string[] | null = null;
  if (rawQ && itemCode) {
    const { product, model, lookupError } = await loadProductAndModel(supabase, itemCode, activeCompanyId(c));
    if (!lookupError) {
      pool = model?.allowed_options?.fabrics ?? null;
      const useColumn = fabricUseColumnFor(product?.category ?? null, product?.sub_category ?? null);
      if (useColumn) retiredCodes = new Set([...retiredCodes, ...retiredByCode(activeTrackingRows, "fabric_code", useColumn)]);
    }
  }

  const colours = coloursOnOffer(
    (data ?? []) as Record<string, unknown>[],
    { retiredSeries, retiredCodes, pool },
    rawQ ? limit : null,
  )
    .map((r: Record<string, unknown>) => ({
    fabricId: r.fabricId ?? r.fabric_id ?? "",
    colourId: r.colourId ?? r.colour_id ?? "",
    label: r.label ?? null,
    swatchHex: r.swatchHex ?? r.swatch_hex ?? null,
    active: (r.active ?? true) as boolean,
    sortOrder: r.sortOrder ?? r.sort_order ?? 0,
  }));
  return c.json({ colours });
});

export default fabricColours;
