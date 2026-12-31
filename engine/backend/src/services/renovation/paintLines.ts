import { litresOfSize, readPaintSaveRequest, resolvePaintSave, splitLineTins, tinMaterials, type PaintCalculation, type PaintOption, type PaintTin, type PaintWorkCatalog, type PieceSku, type SavedPaintLine, type SavedPaintLines } from "../../scm/lib/paint-tins";
import { defaultPainting, type Checked } from "../../scm/lib/material-calculation";
import { loadRawSkus, loadStoredCalculations, loadWorkSkus, toSavedCalculation, type RawSku, type StoredCalculation } from "../../scm/lib/material-calculation-store";
import { formulaFinder, formulaProblem, isDraftCalculation, PAINTING_SUB_CATEGORY, type CalculationSettings, type SavedMaterialCalculation } from "../../scm/shared/material-formula";
import { lineVisible, type CategoryScope } from "../categoryAccess";
import { materialsClosedBy, PROJECT_SO, readLineMaterials, readPlans } from "./betaLines";
import { isMissingRelation, type Db } from "./load";
import type { NormSection } from "../../scm/lib/renovation-validate";

const PAINTING_GROUP = "WORKS";
const MAIN_PAINTING_CODE = "RN-PAINTING";

type PaintChoices = Omit<PaintWorkCatalog, "itemCodes">;
interface PaintBook { rawSkus: RawSku[]; main: CalculationSettings; ownByCode: Map<string, CalculationSettings> }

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

const isUsable = ({ measurements, formulas }: CalculationSettings): boolean =>
  formulas.length > 0 && formulas.every(({ text }) => formulaProblem(text, measurements) === null);

async function loadCalculationsIfReady(db: Db, companyId: number): Promise<StoredCalculation[]> {
  try {
    return await loadStoredCalculations(db, companyId);
  } catch (failure) {
    if (isMissingRelation(failure)) return [];
    throw failure;
  }
}

const mergeCalculations = (calculations: readonly SavedMaterialCalculation[]): CalculationSettings => ({
  measurements: calculations[0].measurements,
  formulas: calculations.flatMap(({ id, measurements, formulas }) => formulas.map((formula) => ({ ...formula, id: `${id ?? ""}:${formula.id}`, measurements }))),
});

async function loadPaintBook(db: Db, companyId: number): Promise<PaintBook> {
  const [rawSkus, works, stored] = await Promise.all([loadRawSkus(db, companyId), loadWorkSkus(db, companyId), loadCalculationsIfReady(db, companyId)]);
  const paintingWorks = works.filter(({ subCategory }) => subCategory === PAINTING_SUB_CATEGORY);
  const usable = [...stored]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .filter(({ workSkuId, subCategories }) => (workSkuId === null ? subCategories.includes(PAINTING_SUB_CATEGORY) : paintingWorks.some(({ id }) => id === workSkuId)))
    .map((row) => toSavedCalculation(row, works))
    .filter((calculation) => !isDraftCalculation(calculation) && isUsable(calculation));
  const calculationsOf = (wantedId: string | null): SavedMaterialCalculation[] => usable.filter(({ workSkuId }) => workSkuId === wantedId);
  const mainWorkId = paintingWorks.find(({ code }) => code === MAIN_PAINTING_CODE)?.id;
  const mainId = usable.some(({ workSkuId }) => workSkuId === mainWorkId) ? mainWorkId : usable.at(0)?.workSkuId;
  const ownByCode = new Map(paintingWorks.flatMap(({ id, code }): Array<[string, CalculationSettings]> => {
    const own = calculationsOf(id);
    return own.length > 0 && id !== mainId ? [[code, mergeCalculations(own)]] : [];
  }));
  const main = mainId === undefined ? defaultPainting() : mergeCalculations(calculationsOf(mainId));
  return { rawSkus, main, ownByCode };
}

function addTin(paintsByKey: Map<string, PaintOption>, sku: RawSku, litres: number, formulaId: string): void {
  const key = sku.modelId ?? sku.code;
  const paint = paintsByKey.get(key) ?? { key, name: sku.modelName ?? sku.name, formulaId, tins: [] };
  paintsByKey.set(key, paint);
  paint.tins.push({ code: sku.code, litres, isPriced: sku.priceSen !== null, priceSen: sku.priceSen });
}

const pieceOf = ({ code, name, priceSen }: RawSku): PieceSku => ({ code, name, priceSen });

const sortedPaints = (paints: Iterable<PaintOption>): PaintOption[] => [...paints]
  .map((paint) => ({
    ...paint,
    tins: paint.tins.sort((left, right) => left.litres - right.litres || preferredTin(left, right))
      .filter((tin, index, sorted) => tin.litres !== sorted[index - 1]?.litres),
  }))
  .sort((left, right) => left.name.localeCompare(right.name));

function choicesFor(rawSkus: readonly RawSku[], settings: CalculationSettings): PaintChoices {
  const paintsByKey = new Map<string, PaintOption>();
  const pieces: PieceSku[] = [];
  const findFormula = formulaFinder(settings.formulas);
  for (const sku of rawSkus) {
    const formulaId = sku.isActive ? findFormula(sku.materialId, sku.subCategory)?.id : undefined;
    if (formulaId === undefined) continue;
    const litres = litresOfSize(sku.sizeLabel);
    if (litres > 0) addTin(paintsByKey, sku, litres, formulaId);
    else pieces.push(pieceOf(sku));
  }
  return { settings, paints: sortedPaints(paintsByKey.values()), pieces };
}

const settingsOfItem = ({ main, ownByCode }: PaintBook, itemCode: string | null): CalculationSettings => ownByCode.get(itemCode ?? "") ?? main;

export async function loadPaintCatalogs(db: Db, companyId: number, draft: CalculationSettings | null): Promise<PaintWorkCatalog[]> {
  if (draft) return [{ itemCodes: [], ...choicesFor(await loadRawSkus(db, companyId), draft) }];
  const { rawSkus, main, ownByCode } = await loadPaintBook(db, companyId);
  const catalogOf = (itemCodes: string[], settings: CalculationSettings): PaintWorkCatalog => {
    const formulas = settings.formulas.map((formula) => ({ ...formula, materialIds: [] }));
    return { itemCodes, ...choicesFor(rawSkus, settings), settings: { ...settings, formulas } };
  };
  return [catalogOf([], main), ...[...ownByCode].map(([code, settings]) => catalogOf([code], settings))];
}

export async function loadPaintChoices(db: Db, companyId: number, draft: CalculationSettings | null, itemCode: string | null): Promise<PaintChoices> {
  if (draft) return choicesFor(await loadRawSkus(db, companyId), draft);
  const book = await loadPaintBook(db, companyId);
  return choicesFor(book.rawSkus, settingsOfItem(book, itemCode));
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
  const [book, plans, closedBy] = await Promise.all([loadPaintBook(db, companyId), readPlans(db, ids), materialsClosedBy(db, ids)]);
  const tinSizedCodes = new Set(book.rawSkus.filter((sku) => litresOfSize(sku.sizeLabel) > 0).map(({ code }) => code));
  const choicesBySettings = new Map<CalculationSettings, PaintChoices>();
  const materials = await readLineMaterials(db, visible.map((line) => ({ id: line.id, itemCode: line.item_code ?? "", qty: Number(line.qty) })), companyId, plans.saved);
  return Object.fromEntries(visible.flatMap((line): Array<[string, SavedPaintLine]> => {
    if (line.category_group !== PAINTING_GROUP || line.sub_category !== PAINTING_SUB_CATEGORY) return [];
    const itemSettings = settingsOfItem(book, line.item_code);
    const { settings, paints: catalog } = choicesBySettings.get(itemSettings) ?? choicesFor(book.rawSkus, itemSettings);
    choicesBySettings.set(itemSettings, { settings, paints: catalog, pieces: [] });
    const calculation = plans.paints.get(line.id);
    const tins = splitLineTins({ materials: materials.get(line.id) ?? [], calculation, catalog, tinSizedCodes, settings });
    return [[line.id, { itemCode: line.item_code ?? "", isCalculated: calculation?.isCalculated ?? false, ...tins, closedBy: closedBy.get(line.id) ?? null }]];
  }));
}

export async function resolveQuotationPaint(db: Db, companyId: number, sections: NormSection[]): Promise<Checked<NormSection[]>> {
  if (!sections.some((section) => section.lines.some((line) => line.paint))) return { ok: true, value: sections };
  const [works, book] = await Promise.all([loadWorkSkus(db, companyId), loadPaintBook(db, companyId)]);
  const paintingCodes = new Set(works.filter(({ subCategory }) => subCategory === PAINTING_SUB_CATEGORY).map(({ code }) => code));
  const resolved: NormSection[] = [];
  for (const section of sections) {
    const lines: NormSection["lines"] = [];
    for (const line of section.lines) {
      const paint = line.paint && paintingCodes.has(line.itemCode ?? "") ? line.paint : null;
      if (!paint?.paints.some(({ tins }) => tins === null)) {
        lines.push({ ...line, paint });
        continue;
      }
      const { settings, paints: catalog } = choicesFor(book.rawSkus, settingsOfItem(book, line.itemCode));
      const calculation = resolvePaintSave(paint, catalog, settings);
      if (!calculation.ok) return { ok: false, message: `${line.description || line.itemCode}: ${calculation.message}` };
      lines.push({ ...line, paint: calculation.value });
    }
    resolved.push({ ...section, lines });
  }
  return { ok: true, value: resolved };
}

interface SoLine { item_code: string | null; qty: number | string }

async function loadOtherLineMaterials(db: Db, soItemId: string, line: SoLine | undefined, companyId: number, catalog: readonly PaintOption[]): Promise<Array<{ code: string; qty: number }>> {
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
  const line = (await rows<SoLine>(db,
    `SELECT item_code, scm.production_line_units(id, qty)::float8 AS qty FROM scm.mfg_sales_order_items WHERE id::text = ?`, soItemId)).at(0);
  const { settings, paints: catalog } = await loadPaintChoices(db, companyId, null, line?.item_code ?? null);
  const calculation = resolvePaintSave(request.value, catalog, settings);
  if (!calculation.ok) return calculation;
  const others = await loadOtherLineMaterials(db, soItemId, line, companyId, catalog);
  return { ok: true, value: { calculation: calculation.value, materials: [...others, ...tinMaterials(calculation.value.paints)] } };
}
