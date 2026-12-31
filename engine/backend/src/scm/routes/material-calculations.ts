import { Hono, type Context } from 'hono';
import type { Db } from '../../services/renovation/load';
import type { Env, Variables } from '../env';
import { requireActiveCompanyId, scopeToCompanyId } from '../lib/companyScope';
import { canWriteScmConfig } from '../lib/houzs-perms';
import { defaultPainting, readMaterialCalculation } from '../lib/material-calculation';
import {
  loadListedWorkIds, loadRawSkus, loadStoredCalculations, loadWorkSkus, toSavedCalculation, toStoredCalculation, upgradeMaterials,
  type RawSku, type StoredCalculation, type WorkSku,
} from '../lib/material-calculation-store';
import { litresOfSize } from '../lib/paint-tins';
import { supabaseAuth } from '../middleware/auth';
import { PAINTING_SUB_CATEGORY, type MaterialCalculation, type SavedMaterialCalculation } from '../shared/material-formula';

type RouteContext = Context<{ Bindings: Env; Variables: Variables }>;
interface CompanyCalculations { works: WorkSku[]; rawSkus: RawSku[]; stored: StoredCalculation[]; calculations: SavedMaterialCalculation[] }

const TABLE = 'material_calculations';
const MAIN_PAINTING_CODE = 'RN-PAINTING';
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const VERSION_LIMIT = 2_147_483_647;
const UNIQUE_VIOLATION = '23505';

const refuse = (c: RouteContext, status: 400 | 403 | 404 | 409, error: string, message: string) => c.json({ error, message }, status);
const workTaken = (c: RouteContext, workName: string) => refuse(c, 409, 'work_taken', `There is already a calculation for ${workName}.`);
const saveFailed = (c: RouteContext, failure: { code?: string; message: string }, workName: string) => (failure.code === UNIQUE_VIOLATION
  ? workTaken(c, workName)
  : c.json({ error: 'save_failed', message: 'The calculation could not be saved. Try again.', detail: failure.message }, 500));

const database = (c: RouteContext): Db => c.env.DB as unknown as Db;
const byName = (left: { name: string }, right: { name: string }): number => left.name.localeCompare(right.name);

async function loadCompanyCalculations(c: RouteContext, companyId: number): Promise<CompanyCalculations> {
  const db = database(c);
  const [works, rawSkus, stored] = await Promise.all([loadWorkSkus(db, companyId), loadRawSkus(db, companyId), loadStoredCalculations(db, companyId)]);
  return { works, rawSkus, stored, calculations: stored.map((row) => toSavedCalculation(row, works, rawSkus)) };
}

async function unsavedPainting(c: RouteContext, companyId: number, { works, rawSkus, stored }: CompanyCalculations): Promise<SavedMaterialCalculation | null> {
  const paintingWorks = works.filter(({ subCategory }) => subCategory === PAINTING_SUB_CATEGORY);
  const isCovered = stored.some(({ workSkuId, subCategories }) => (workSkuId === null
    ? subCategories.includes(PAINTING_SUB_CATEGORY)
    : paintingWorks.some(({ id }) => id === workSkuId)));
  if (isCovered) return null;
  let work = paintingWorks.find(({ code }) => code === MAIN_PAINTING_CODE);
  if (!work) {
    const listedIds = await loadListedWorkIds(database(c), companyId, paintingWorks);
    work = paintingWorks.find(({ id }) => listedIds.has(id));
  }
  return work ? { id: null, version: 0, workSkuId: work.id, name: work.name, ...defaultPainting(upgradeMaterials(rawSkus)) } : null;
}

function materialChoice(materialId: string, skus: readonly RawSku[]) {
  const activeSkus = skus.filter(({ isActive }) => isActive);
  const shown = activeSkus.length > 0 ? activeSkus : skus;
  const choice = { id: materialId, name: shown[0].modelName ?? shown[0].name, isActive: activeSkus.length > 0 };
  const tins = shown.filter(({ sizeLabel }) => litresOfSize(sizeLabel) > 0);
  if (tins.length === 0) {
    const piece = shown.find(({ covers }) => covers !== null);
    return { ...choice, isPaint: false, covers: piece?.covers ?? null, coversUnit: piece?.coversUnit ?? null };
  }
  const tinCovers = tins.flatMap(({ sizeLabel, covers, coversUnit }) => (coversUnit === 'sqft' && covers !== null && covers > 0 ? [covers / litresOfSize(sizeLabel)] : []));
  const covers = tinCovers.length > 0 ? Math.min(...tinCovers) : null;
  return { ...choice, isPaint: true, covers, coversUnit: covers === null ? null : 'sqft' };
}

function materialChoices(rawSkus: readonly RawSku[], calculations: readonly SavedMaterialCalculation[]) {
  const usedIds = new Set(calculations.flatMap(({ formulas }) => formulas.flatMap(({ materialIds }) => materialIds)));
  const skusByMaterial = new Map<string, RawSku[]>();
  for (const sku of rawSkus) {
    const skus = skusByMaterial.get(sku.materialId);
    if (skus) skus.push(sku);
    else skusByMaterial.set(sku.materialId, [sku]);
  }
  return [...skusByMaterial].map(([materialId, skus]) => materialChoice(materialId, skus))
    .filter(({ id, isActive }) => isActive || usedIds.has(id))
    .sort(byName);
}

function materialRefusal(calculation: MaterialCalculation, own: SavedMaterialCalculation | undefined, rawSkus: readonly RawSku[]): string | null {
  const allowedIds = new Set([...upgradeMaterials(rawSkus).map(({ id }) => id), ...(own?.formulas.flatMap(({ materialIds }) => materialIds) ?? [])]);
  const unknownId = calculation.formulas.flatMap(({ materialIds }) => materialIds).find((id) => !allowedIds.has(id));
  if (unknownId === undefined) return null;
  const sku = rawSkus.find(({ materialId }) => materialId === unknownId);
  return sku ? `${sku.modelName ?? sku.name} is not an active raw material. Take it out.` : 'A raw material no longer exists. Pick it again.';
}

interface SaveRequest { body: Record<string, unknown>; calculation: MaterialCalculation; work: WorkSku; company: CompanyCalculations }

async function readRequest(c: RouteContext, companyId: number, ownId: string | null): Promise<SaveRequest | { refusal: Response }> {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  const company = await loadCompanyCalculations(c, companyId);
  const nameOf = (id: string): string => {
    const sku = company.rawSkus.find(({ materialId }) => materialId === id);
    return sku ? sku.modelName ?? sku.name : 'A raw material';
  };
  const checkedInput = readMaterialCalculation(body, nameOf);
  const invalid = (message: string) => ({ refusal: refuse(c, 400, 'invalid_calculation', message) });
  if (!body || !checkedInput.ok) return invalid(checkedInput.ok ? 'The request is not valid.' : checkedInput.message);
  const calculation = checkedInput.value;
  const work = company.works.find(({ id }) => id === calculation.workSkuId);
  if (!work) return invalid('That work SKU does not exist. Pick another one.');
  const own = company.calculations.find(({ id }) => id === ownId);
  if (own?.workSkuId !== work.id && !(await loadListedWorkIds(database(c), companyId, [work])).has(work.id)) {
    return invalid(`${work.name} is not an active in-house SKU.`);
  }
  const problem = materialRefusal(calculation, own, company.rawSkus);
  if (problem) return invalid(problem);
  if (company.calculations.some(({ id, workSkuId }) => id !== ownId && workSkuId === work.id)) return { refusal: workTaken(c, work.name) };
  return { body, calculation, work, company };
}

const toColumns = ({ measurements, formulas }: MaterialCalculation, work: WorkSku) => ({
  name: work.name, sub_categories: work.subCategory ? [work.subCategory] : [], work_sku_id: work.id, measurements, formulas,
});

const savedOf = (row: Record<string, unknown>, { works, rawSkus }: CompanyCalculations): SavedMaterialCalculation =>
  toSavedCalculation(toStoredCalculation(row), works, rawSkus);

export const materialCalculations = new Hono<{ Bindings: Env; Variables: Variables }>();
materialCalculations.use('*', supabaseAuth);
materialCalculations.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && !canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the calculations.');
  const id = c.req.path.split('/').at(-1) ?? '';
  if (['PUT', 'DELETE'].includes(c.req.method) && !UUID_PATTERN.test(id)) return refuse(c, 404, 'not_found', 'That calculation does not exist.');
  await next();
});

materialCalculations.get('/', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const loaded = await loadCompanyCalculations(c, company.companyId);
  const unsaved = await unsavedPainting(c, company.companyId, loaded);
  const calculations = [...loaded.calculations, ...(unsaved ? [unsaved] : [])].sort(byName);
  return c.json({ calculations, canEdit: canWriteScmConfig(c) });
});

materialCalculations.get('/choices', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const db = database(c);
  const { works, rawSkus, stored, calculations } = await loadCompanyCalculations(c, company.companyId);
  const listedIds = await loadListedWorkIds(db, company.companyId, works);
  const usedIds = new Set(stored.map(({ workSkuId }) => workSkuId));
  const offered = works.filter(({ id }) => listedIds.has(id) || usedIds.has(id))
    .map(({ id, code, name }) => ({ id, code, name, isListed: listedIds.has(id) }));
  return c.json({ works: offered.sort(byName), materials: materialChoices(rawSkus, calculations) });
});

materialCalculations.post('/', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const request = await readRequest(c, company.companyId, null);
  if ('refusal' in request) return request.refusal;
  const { data, error } = await c.get('supabase').from(TABLE)
    .insert({ ...toColumns(request.calculation, request.work), company_id: company.companyId, updated_by: c.get('houzsUser')?.id ?? null }).select('*').single();
  if (error) return saveFailed(c, error, request.work.name);
  return c.json({ ok: true, calculation: savedOf(data as Record<string, unknown>, request.company) }, 201);
});

materialCalculations.put('/:id', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const id = c.req.param('id');
  const request = await readRequest(c, company.companyId, id);
  if ('refusal' in request) return request.refusal;
  const version = Number(request.body.version);
  if (!Number.isInteger(version) || version < 1 || version >= VERSION_LIMIT) return refuse(c, 400, 'invalid_calculation', 'Send the version you opened.');
  const { data, error } = await scopeToCompanyId(
    c.get('supabase').from(TABLE)
      .update({ ...toColumns(request.calculation, request.work), version: version + 1, updated_at: new Date().toISOString(), updated_by: c.get('houzsUser')?.id ?? null })
      .eq('id', id).eq('version', version),
    company.companyId,
  ).select('*').maybeSingle();
  if (error) return saveFailed(c, error, request.work.name);
  if (!data) return refuse(c, 409, 'changed_meanwhile', 'Someone else changed or deleted this calculation. Press Cancel to load the latest.');
  return c.json({ ok: true, calculation: savedOf(data as Record<string, unknown>, request.company) });
});

materialCalculations.delete('/:id', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const { data, error } = await scopeToCompanyId(c.get('supabase').from(TABLE).delete().eq('id', c.req.param('id')), company.companyId).select('id').maybeSingle();
  if (error) return c.json({ error: 'delete_failed', message: 'The calculation could not be deleted. Try again.', detail: error.message }, 500);
  return data ? c.json({ ok: true }) : refuse(c, 404, 'not_found', 'That calculation does not exist.');
});
