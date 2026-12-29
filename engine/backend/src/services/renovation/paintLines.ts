import { formulaIdFor, litresOfSize, readPaintSaveRequest, resolvePaintSave, splitLineTins, tinMaterials, type PaintCalculation, type PaintCatalog, type PaintOption, type PaintTin, type PieceSku, type SavedPaintLine, type SavedPaintLines } from "../../scm/lib/paint-tins";
import { readMaterialCalculation, type Checked } from "../../scm/lib/material-calculation";
import { DEFAULT_PAINTING, PAINTING_SUB_CATEGORY, type CalculationSettings, type MaterialFormula } from "../../scm/shared/material-formula";
import { lineVisible, type CategoryScope } from "../categoryAccess";
import { materialsClosedBy, PROJECT_SO, readLineMaterials, readPlans } from "./betaLines";
import { isMissingRelation, type Db } from "./load";

const PAINTING_GROUP = "WORKS";
const DEFAULT_SETTINGS: CalculationSettings = { measurements: DEFAULT_PAINTING.measurements, formulas: DEFAULT_PAINTING.formulas };

interface PaintSkuRow {
  raw_material_count: number | string; code: string | null; sub_category: string; name: string | null; size_label: string | null; model_id: string | null; model_name: string | null;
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

async function loadPaintSettings(db: Db, companyId: number): Promise<CalculationSettings> {
  try {
    const [saved] = await rows<{ name: unknown; sub_categories: unknown; measurements: unknown; formulas: unknown }>(db,
      `SELECT name, sub_categories, measurements, formulas FROM scm.material_calculations
        WHERE company_id = ? AND sub_categories @> ?::text::jsonb LIMIT 1`,
      companyId, JSON.stringify([PAINTING_SUB_CATEGORY]));
    const calculation = readMaterialCalculation(saved && { ...saved, subCategories: saved.sub_categories });
    return calculation.ok ? { measurements: calculation.value.measurements, formulas: calculation.value.formulas } : DEFAULT_SETTINGS;
  } catch (failure) {
    if (isMissingRelation(failure)) return DEFAULT_SETTINGS;
    throw failure;
  }
}

function addTin(paintsByKey: Map<string, PaintOption>, sku: PaintSkuRow & { code: string }, litres: number, formulas: readonly MaterialFormula[]): void {
  const key = sku.model_id ?? sku.code;
  const paint = paintsByKey.get(key)
    ?? { key, name: sku.model_name ?? sku.name ?? sku.code, formulaId: formulaIdFor(formulas, sku.sub_category), coveragePerLitre: null, tins: [] };
  paintsByKey.set(key, paint);
  const priceSen = sku.price_sen === null ? null : Number(sku.price_sen);
  paint.tins.push({ code: sku.code, litres, isPriced: priceSen !== null, priceSen });
  if (sku.covers_unit === "sqft" && Number(sku.covers) > 0) {
    paint.coveragePerLitre = Math.min(paint.coveragePerLitre ?? Infinity, Number(sku.covers) / litres);
  }
}

const pieceOf = (sku: PaintSkuRow & { code: string }): PieceSku => ({
  code: sku.code, name: sku.name ?? sku.code, subCategory: sku.sub_category, covers: sku.covers === null ? null : Number(sku.covers),
  coversUnit: sku.covers_unit, priceSen: sku.price_sen === null ? null : Number(sku.price_sen),
});

async function loadPaintCatalog(db: Db, companyId: number, formulas: readonly MaterialFormula[]): Promise<Pick<PaintCatalog, "paints" | "pieces" | "rawMaterialCount">> {
  const subCategories = formulas.flatMap((formula) => formula.subCategories);
  const skus = await rows<PaintSkuRow>(db,
    `SELECT total.raw_material_count, sku.*
       FROM (SELECT count(DISTINCT coalesce(model_id::text, code))::int AS raw_material_count FROM scm.mfg_products
              WHERE company_id = ? AND category::text = 'RAW' AND status::text = 'ACTIVE') total
       LEFT JOIN (SELECT p.code, p.name, p.sub_category, p.size_label, p.model_id::text AS model_id, pm.name AS model_name, p.piece_covers::float8 AS covers, p.piece_covers_unit AS covers_unit,
                         (SELECT b.unit_price_sen FROM scm.supplier_material_bindings b
                           WHERE b.material_kind = 'mfg_product' AND b.company_id = p.company_id AND b.item_code = p.code AND b.unit_price_sen > 0 AND b.currency::text = 'MYR'
                           ORDER BY b.is_main_supplier DESC NULLS LAST, b.unit_price_sen LIMIT 1) AS price_sen
                    FROM scm.mfg_products p LEFT JOIN scm.product_models pm ON pm.id = p.model_id
                   WHERE p.company_id = ? AND p.category::text = 'RAW' AND p.status::text = 'ACTIVE'
                     AND p.sub_category IN (SELECT jsonb_array_elements_text(?::text::jsonb))) sku ON true
      ORDER BY sku.code`,
    companyId, companyId, JSON.stringify(subCategories));
  const paintsByKey = new Map<string, PaintOption>();
  const pieces: PieceSku[] = [];
  for (const sku of skus) {
    const { code } = sku;
    if (code === null) continue;
    const litres = litresOfSize(sku.size_label);
    if (litres > 0) addTin(paintsByKey, { ...sku, code }, litres, formulas);
    else pieces.push(pieceOf({ ...sku, code }));
  }
  const paints = [...paintsByKey.values()]
    .map((paint) => ({
      ...paint,
      tins: paint.tins.sort((left, right) => left.litres - right.litres || preferredTin(left, right))
        .filter((tin, index, sorted) => tin.litres !== sorted[index - 1]?.litres),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return { paints, pieces, rawMaterialCount: Number(skus[0]?.raw_material_count ?? 0) };
}

export async function loadPaintChoices(db: Db, companyId: number, draft: CalculationSettings | null): Promise<Pick<PaintCatalog, "paints" | "pieces" | "rawMaterialCount" | "settings">> {
  const settings = draft ?? await loadPaintSettings(db, companyId);
  return { settings, ...await loadPaintCatalog(db, companyId, settings.formulas) };
}

async function loadTinSizedCodes(db: Db, companyId: number): Promise<Set<string>> {
  const skus = await rows<{ code: string; size_label: string | null }>(db,
    `SELECT code, size_label FROM scm.mfg_products WHERE company_id = ? AND category::text = 'RAW' AND size_label IS NOT NULL`, companyId);
  return new Set(skus.filter((sku) => litresOfSize(sku.size_label) > 0).map(({ code }) => code));
}

export async function loadPaintingCodes(db: Db, companyId: number, scope: CategoryScope | null): Promise<string[]> {
  if (!lineVisible(scope, PAINTING_GROUP, PAINTING_SUB_CATEGORY)) return [];
  const skus = await rows<{ code: string }>(db,
    `SELECT code FROM scm.mfg_products WHERE company_id = ? AND category_group = ? AND sub_category = ? AND status::text = 'ACTIVE' ORDER BY code`,
    companyId, PAINTING_GROUP, PAINTING_SUB_CATEGORY);
  return skus.map(({ code }) => code);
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
  const [{ settings, paints: catalog }, tinSizedCodes, plans, closedBy] = await Promise.all([
    loadPaintChoices(db, companyId, null), loadTinSizedCodes(db, companyId), readPlans(db, ids), materialsClosedBy(db, ids),
  ]);
  const materials = await readLineMaterials(db, visible.map((line) => ({ id: line.id, itemCode: line.item_code ?? "", qty: Number(line.qty) })), companyId, plans.saved);
  return Object.fromEntries(visible.flatMap((line): Array<[string, SavedPaintLine]> => {
    if (line.category_group !== PAINTING_GROUP || line.sub_category !== PAINTING_SUB_CATEGORY) return [];
    const calculation = plans.paints.get(line.id);
    const tins = splitLineTins({ materials: materials.get(line.id) ?? [], calculation, catalog, tinSizedCodes, settings });
    return [[line.id, { isCalculated: calculation?.isCalculated ?? false, ...tins, closedBy: closedBy.get(line.id) ?? null }]];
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
  const { settings, paints: catalog } = await loadPaintChoices(db, companyId, null);
  const calculation = resolvePaintSave(request.value, catalog, settings);
  if (!calculation.ok) return calculation;
  const others = await loadOtherLineMaterials(db, soItemId, companyId, catalog);
  return { ok: true, value: { calculation: calculation.value, materials: [...others, ...tinMaterials(calculation.value.paints)] } };
}
