import type { Db } from '../../services/renovation/load';
import type { Measurement, SavedMaterialCalculation } from '../shared/material-formula';
import { resolveDefaultParty, type BindingForParty } from './default-supply-party';
import { readStoredMeasurements, upgradeFormulas, withCoverageInput } from './material-calculation';

const INHOUSE_SUPPLIER_CODE = 'INHOUSE';

export interface RawSku {
  materialId: string; code: string; name: string; modelId: string | null; modelName: string | null; subCategory: string;
  sizeLabel: string | null; isActive: boolean; covers: number | null; coversUnit: string | null; priceSen: number | null;
}
export interface WorkSku { id: string; code: string; name: string; subCategory: string | null; isActive: boolean }
export interface RawSubCategory { code: string; label: string }
export interface StoredCalculation {
  id: string; version: number; name: string; workSkuId: string | null; subCategories: string[]; measurements: Measurement[]; formulas: unknown; updatedAt: string;
}

interface RawSkuRow {
  id: string; code: string; name: string | null; model_id: string | null; model_name: string | null; sub_category: string | null;
  size_label: string | null; is_active: boolean; covers: number | string | null; covers_unit: string | null; price_sen: number | string | null;
}
interface WorkSkuRow { id: string; code: string; name: string | null; sub_category: string | null; is_active: boolean }

async function rows<T>(db: Db, sql: string, ...args: unknown[]): Promise<T[]> {
  const { results } = await db.prepare(sql).bind(...args).all<T>();
  return results ?? [];
}

const numberOrNull = (amount: number | string | null): number | null => (amount === null ? null : Number(amount));

export async function loadRawSkus(db: Db, companyId: number): Promise<RawSku[]> {
  const skus = await rows<RawSkuRow>(db,
    `SELECT p.id, p.code, p.name, p.model_id::text AS model_id, pm.name AS model_name, p.sub_category, p.size_label,
            p.status::text = 'ACTIVE' AS is_active, p.piece_covers::float8 AS covers, p.piece_covers_unit AS covers_unit,
            (SELECT b.unit_price_sen FROM scm.supplier_material_bindings b
              WHERE b.material_kind = 'mfg_product' AND b.company_id = p.company_id AND b.item_code = p.code AND b.unit_price_sen > 0 AND b.currency::text = 'MYR'
              ORDER BY b.is_main_supplier DESC NULLS LAST, b.unit_price_sen LIMIT 1) AS price_sen
       FROM scm.mfg_products p LEFT JOIN scm.product_models pm ON pm.id = p.model_id
      WHERE p.company_id = ? AND p.category::text = 'RAW'
      ORDER BY p.code`,
    companyId);
  return skus.map((sku) => ({
    materialId: sku.model_id ?? sku.id, code: sku.code, name: sku.name ?? sku.code, modelId: sku.model_id, modelName: sku.model_name,
    subCategory: sku.sub_category ?? '', sizeLabel: sku.size_label, isActive: sku.is_active,
    covers: numberOrNull(sku.covers), coversUnit: sku.covers_unit, priceSen: numberOrNull(sku.price_sen),
  }));
}

export const loadRawSubCategories = (db: Db): Promise<RawSubCategory[]> =>
  rows<RawSubCategory>(db, `SELECT code, label FROM scm.product_sub_categories WHERE group_code = 'RAW' ORDER BY sort_order, label`);

export async function loadWorkSkus(db: Db, companyId: number): Promise<WorkSku[]> {
  const skus = await rows<WorkSkuRow>(db,
    `SELECT id, code, name, sub_category, status::text = 'ACTIVE' AS is_active FROM scm.mfg_products
      WHERE company_id = ? AND category::text = 'WORKS' ORDER BY code`,
    companyId);
  return skus.map((sku) => ({ id: sku.id, code: sku.code, name: sku.name ?? sku.code, subCategory: sku.sub_category, isActive: sku.is_active }));
}

export async function loadListedWorkIds(db: Db, companyId: number, works: readonly WorkSku[]): Promise<Set<string>> {
  const bindings = await rows<BindingForParty & { item_code: string; supplier_code: string }>(db,
    `SELECT b.id, b.item_code, b.supplier_id, b.is_main_supplier, b.unit_price_sen, s.code AS supplier_code
       FROM scm.supplier_material_bindings b JOIN scm.suppliers s ON s.id = b.supplier_id
      WHERE b.company_id = ? AND b.material_kind = 'mfg_product'
        AND b.item_code IN (SELECT code FROM scm.mfg_products WHERE company_id = ? AND category::text = 'WORKS')`,
    companyId, companyId);
  const isInhouse = ({ code }: WorkSku): boolean => {
    const own = bindings.filter((binding) => binding.item_code === code);
    const party = resolveDefaultParty(own);
    // Works start on In-house (migration 0221), so one with no supplier yet is in-house too.
    return own.length === 0 || own.some((binding) => binding.id === party?.bindingId && binding.supplier_code === INHOUSE_SUPPLIER_CODE);
  };
  return new Set(works.filter((work) => work.isActive && isInhouse(work)).map(({ id }) => id));
}

export function toStoredCalculation(row: Record<string, unknown>): StoredCalculation {
  return {
    id: String(row.id), version: Number(row.version), name: String(row.name),
    workSkuId: typeof row.work_sku_id === 'string' ? row.work_sku_id : null,
    subCategories: Array.isArray(row.sub_categories) ? row.sub_categories.map(String) : [],
    measurements: readStoredMeasurements(row.measurements), formulas: row.formulas, updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

// SELECT * so that a database without work_sku_id (migration 0587) still reads.
export async function loadStoredCalculations(db: Db, companyId: number): Promise<StoredCalculation[]> {
  const stored = await rows<Record<string, unknown>>(db, 'SELECT * FROM scm.material_calculations WHERE company_id = ? ORDER BY name, created_at, id', companyId);
  return stored.map(toStoredCalculation);
}

export function toSavedCalculation(
  { id, version, name, workSkuId, measurements, formulas }: StoredCalculation, works: readonly WorkSku[],
): SavedMaterialCalculation {
  return {
    id, version, workSkuId, name: works.find((work) => work.id === workSkuId)?.name ?? name,
    ...withCoverageInput({ measurements, formulas: upgradeFormulas(formulas, measurements) }),
  };
}
