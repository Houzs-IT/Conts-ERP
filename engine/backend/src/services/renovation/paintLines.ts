import { readPaintSaveRequest, resolvePaintSave, tinMaterials, type PaintCalculation, type PaintOption, type PaintTin, type SavedPaint, type SavedPaintLine, type SavedPaintLines } from "../../scm/lib/paint-tins";
import type { Checked } from "../../scm/lib/material-calculation";
import { lineVisible, type CategoryScope } from "../categoryAccess";
import { materialsClosedBy, PROJECT_SO, readLineMaterials, readPlans, type LineMaterial } from "./betaLines";
import type { Db } from "./load";

const PAINTING_GROUP = "WORKS";
const PAINTING_SUB_CATEGORY = "PAINTING";
const LITRE_SIZE = /^(\d+(?:\.\d+)?)\s*L$/i;
const PAINT_CODE_PREFIX = "PNT-";
const DEFAULT_COATS = 2;
const DEFAULT_SPARE_PERCENT = 5;

interface PaintSkuRow {
  code: string; name: string | null; size_label: string | null; model_id: string | null; model_name: string | null;
  covers: number | string | null; covers_unit: string | null; price_sen: number | string | null;
}

interface OrderLineRow {
  id: string; item_code: string | null; qty: number | string;
  cat_code: string | null; sub_code: string | null; category_group: string | null; sub_category: string | null;
}

async function rows<T>(db: Db, sql: string, ...args: unknown[]): Promise<T[]> {
  const { results } = await db.prepare(sql).bind(...args).all<T>();
  return results ?? [];
}

const preferredTin = (left: PaintTin, right: PaintTin): number =>
  Number(right.isPriced) - Number(left.isPriced) || (left.priceSen ?? 0) - (right.priceSen ?? 0) || left.code.localeCompare(right.code);

export async function loadPaintCatalog(db: Db, companyId: number): Promise<PaintOption[]> {
  const skus = await rows<PaintSkuRow>(db,
    `SELECT p.code, p.name, p.size_label, p.model_id::text AS model_id, pm.name AS model_name, p.piece_covers::float8 AS covers, p.piece_covers_unit AS covers_unit,
            (SELECT b.unit_price_sen FROM scm.supplier_material_bindings b
              WHERE b.material_kind = 'mfg_product' AND b.company_id = p.company_id AND b.item_code = p.code AND b.unit_price_sen > 0 AND b.currency::text = 'MYR'
              ORDER BY b.is_main_supplier DESC NULLS LAST, b.unit_price_sen LIMIT 1) AS price_sen
       FROM scm.mfg_products p LEFT JOIN scm.product_models pm ON pm.id = p.model_id
      WHERE p.company_id = ? AND p.category::text = 'RAW' AND p.status::text = 'ACTIVE' AND (p.code LIKE 'PNT-%' OR p.sub_category = 'PAINT_SEALANT')
      ORDER BY p.code`, companyId);
  const paintsByKey = new Map<string, PaintOption>();
  for (const sku of skus) {
    const litres = Number(LITRE_SIZE.exec(sku.size_label?.trim() ?? "")?.[1] ?? 0);
    if (!(litres > 0)) continue;
    const key = sku.model_id ?? sku.code;
    const paint = paintsByKey.get(key) ?? { key, name: sku.model_name ?? sku.name ?? sku.code, coveragePerLitre: null, tins: [] };
    paintsByKey.set(key, paint);
    const priceSen = sku.price_sen === null ? null : Number(sku.price_sen);
    paint.tins.push({ code: sku.code, litres, isPriced: priceSen !== null, priceSen });
    if (sku.covers_unit === "sqft" && Number(sku.covers) > 0) {
      paint.coveragePerLitre = Math.min(paint.coveragePerLitre ?? Infinity, Number(sku.covers) / litres);
    }
  }
  return [...paintsByKey.values()]
    .map((paint) => ({
      ...paint,
      tins: paint.tins.sort((left, right) => left.litres - right.litres || preferredTin(left, right))
        .filter((tin, index, sorted) => tin.litres !== sorted[index - 1]?.litres),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function loadPaintingCodes(db: Db, companyId: number, scope: CategoryScope | null): Promise<string[]> {
  if (!lineVisible(scope, PAINTING_GROUP, PAINTING_SUB_CATEGORY)) return [];
  const skus = await rows<{ code: string }>(db,
    `SELECT code FROM scm.mfg_products WHERE company_id = ? AND category_group = ? AND sub_category = ? AND status::text = 'ACTIVE' ORDER BY code`,
    companyId, PAINTING_GROUP, PAINTING_SUB_CATEGORY);
  return skus.map(({ code }) => code);
}

function paintsFromMaterials(materials: readonly LineMaterial[], catalog: readonly PaintOption[]): SavedPaint[] {
  return catalog.flatMap((paint) => {
    const tins = materials.filter(({ code }) => paint.tins.some((tin) => tin.code === code)).map(({ code, qty }) => ({ code, count: qty }));
    return tins.length ? [{ key: paint.key, need: null, unit: "sqft" as const, openings: null, coats: DEFAULT_COATS, sparePercent: DEFAULT_SPARE_PERCENT, tins }] : [];
  });
}

function keptPaints(calculation: PaintCalculation, catalog: readonly PaintOption[]): SavedPaint[] {
  return calculation.paints.flatMap((saved) => {
    const paint = catalog.find(({ key }) => key === saved.key);
    const tins = saved.tins.filter(({ code }) => paint?.tins.some((tin) => tin.code === code));
    return tins.length ? [{ ...saved, tins }] : [];
  });
}

export async function loadLinePaints(db: Db, projectId: number, companyId: number, docNo: string, scope: CategoryScope | null): Promise<SavedPaintLines> {
  const orderLines = await rows<OrderLineRow>(db,
    `SELECT i.id::text AS id, i.item_code, scm.production_line_units(i.id, i.qty)::float8 AS qty, cg.code AS cat_code, sc.code AS sub_code, prod.category_group, prod.sub_category
       FROM scm.mfg_sales_order_items i JOIN scm.mfg_sales_orders so ON so.doc_no = i.doc_no
       LEFT JOIN LATERAL (SELECT p.category_group, p.sub_category FROM scm.mfg_products p
                           WHERE p.code = i.item_code AND p.company_id = so.company_id ORDER BY (p.status::text = 'ACTIVE') DESC LIMIT 1) prod ON true
       LEFT JOIN scm.product_category_groups cg ON cg.code = prod.category_group
       LEFT JOIN scm.product_sub_categories sc ON sc.group_code = cg.code AND sc.code = prod.sub_category
      WHERE ${PROJECT_SO} AND i.doc_no = ? AND NOT coalesce(i.cancelled, false)`,
    projectId, companyId, docNo);
  const visible = orderLines.filter((line) => lineVisible(scope, line.cat_code, line.sub_code));
  const ids = visible.map(({ id }) => id);
  const [catalog, plans, closedBy] = await Promise.all([loadPaintCatalog(db, companyId), readPlans(db, ids), materialsClosedBy(db, ids)]);
  const materials = await readLineMaterials(db, visible.map((line) => ({ id: line.id, itemCode: line.item_code ?? "", qty: Number(line.qty) })), companyId, plans.saved);
  const catalogCodes = new Set(catalog.flatMap((paint) => paint.tins.map(({ code }) => code)));
  return Object.fromEntries(visible.flatMap((line): Array<[string, SavedPaintLine]> => {
    const calculation = plans.paints.get(line.id);
    if (line.category_group !== PAINTING_GROUP || line.sub_category !== PAINTING_SUB_CATEGORY) return [];
    const lineMaterials = materials.get(line.id) ?? [];
    const calculatedPaints = calculation ? keptPaints(calculation, catalog) : [];
    const calculatedCodes = new Set(tinMaterials(calculatedPaints).map(({ code }) => code));
    const paints = [...calculatedPaints, ...paintsFromMaterials(lineMaterials.filter(({ code }) => !calculatedCodes.has(code)), catalog)];
    const savedTinCodes = new Set(calculation ? tinMaterials(calculation.paints).map(({ code }) => code) : []);
    const unlistedTins = lineMaterials
      .filter(({ code }) => !catalogCodes.has(code) && (savedTinCodes.has(code) || code.startsWith(PAINT_CODE_PREFIX)))
      .map(({ code, name, qty }) => ({ code, name: name ?? code, count: qty }));
    return [[line.id, { isCalculated: calculation?.isCalculated ?? false, paints, unlistedTins, closedBy: closedBy.get(line.id) ?? null }]];
  }));
}

export async function loadOtherLineMaterials(db: Db, soItemId: string, companyId: number, catalog: readonly PaintOption[]): Promise<Array<{ code: string; qty: number }>> {
  const [line] = await rows<{ item_code: string | null; qty: number | string }>(db,
    `SELECT item_code, scm.production_line_units(id, qty)::float8 AS qty FROM scm.mfg_sales_order_items WHERE id::text = ?`, soItemId);
  const plans = await readPlans(db, [soItemId]);
  const materials = await readLineMaterials(db, [{ id: soItemId, itemCode: line?.item_code ?? "", qty: Number(line?.qty ?? 0) }], companyId, plans.saved);
  const tinCodes = new Set(catalog.flatMap((paint) => paint.tins.map(({ code }) => code)));
  return (materials.get(soItemId) ?? []).filter(({ code }) => !tinCodes.has(code)).map(({ code, qty }) => ({ code, qty }));
}

export async function planPaintSave(
  db: Db, soItemId: string, companyId: number, input: unknown,
): Promise<Checked<{ calculation: PaintCalculation; materials: Array<{ code: string; qty: number }> }>> {
  const request = readPaintSaveRequest(input);
  if (!request.ok) return request;
  const catalog = await loadPaintCatalog(db, companyId);
  const calculation = resolvePaintSave(request.value, catalog);
  if (!calculation.ok) return calculation;
  const others = await loadOtherLineMaterials(db, soItemId, companyId, catalog);
  return { ok: true, value: { calculation: calculation.value, materials: [...others, ...tinMaterials(calculation.value.paints)] } };
}
