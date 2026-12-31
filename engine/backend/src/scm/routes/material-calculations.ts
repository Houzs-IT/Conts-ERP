import { Hono, type Context } from 'hono';
import type { Db } from '../../services/renovation/load';
import type { Env, Variables } from '../env';
import { requireActiveCompanyId, scopeToCompanyId } from '../lib/companyScope';
import { canWriteScmConfig } from '../lib/houzs-perms';
import { DEFAULT_PAINTING_FORMULA_ID, defaultPainting, readDraftCalculation, readMaterialCalculation, withoutClaimed } from '../lib/material-calculation';
import {
  loadListedWorkIds, loadRawSkus, loadRawSubCategories, loadStoredCalculations, loadWorkSkus, toSavedCalculation, toStoredCalculation,
  type RawSku, type StoredCalculation, type WorkSku,
} from '../lib/material-calculation-store';
import { litresOfSize } from '../lib/paint-tins';
import { supabaseAuth } from '../middleware/auth';
import { PAINTING_SUB_CATEGORY, isDraftCalculation, type MaterialCalculation, type SavedMaterialCalculation } from '../shared/material-formula';

type RouteContext = Context<{ Bindings: Env; Variables: Variables }>;
interface CompanyCalculations { works: WorkSku[]; rawSkus: RawSku[]; stored: StoredCalculation[]; calculations: SavedMaterialCalculation[] }

const TABLE = 'material_calculations';
const MAIN_PAINTING_CODE = 'RN-PAINTING';
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const VERSION_LIMIT = 2_147_483_647;

const refuse = (c: RouteContext, status: 400 | 403 | 404 | 409, error: string, message: string) => c.json({ error, message }, status);
const saveFailed = (c: RouteContext, failure: { message: string }) =>
  c.json({ error: 'save_failed', message: 'The calculation could not be saved. Try again.', detail: failure.message }, 500);

const database = (c: RouteContext): Db => c.env.DB as unknown as Db;
const byName = (left: { name: string }, right: { name: string }): number => left.name.localeCompare(right.name);

async function loadCompanyCalculations(c: RouteContext, companyId: number): Promise<CompanyCalculations> {
  const db = database(c);
  const [works, rawSkus, stored] = await Promise.all([loadWorkSkus(db, companyId), loadRawSkus(db, companyId), loadStoredCalculations(db, companyId)]);
  return { works, rawSkus, stored, calculations: stored.map((row) => toSavedCalculation(row, works)) };
}

async function unsavedPainting(c: RouteContext, companyId: number, { works, stored, calculations }: CompanyCalculations): Promise<SavedMaterialCalculation | null> {
  const paintingWorks = works.filter(({ subCategory }) => subCategory === PAINTING_SUB_CATEGORY);
  const draftIds = new Set(calculations.filter(isDraftCalculation).map(({ id }) => id));
  const isCovered = stored.filter(({ id }) => !draftIds.has(id)).some(({ workSkuId, subCategories }) => (workSkuId === null
    ? subCategories.includes(PAINTING_SUB_CATEGORY)
    : paintingWorks.some(({ id }) => id === workSkuId)));
  if (isCovered) return null;
  let work = paintingWorks.find(({ code }) => code === MAIN_PAINTING_CODE);
  if (!work) {
    const listedIds = await loadListedWorkIds(database(c), companyId, paintingWorks);
    work = paintingWorks.find(({ id }) => listedIds.has(id));
  }
  return work ? { id: null, version: 0, workSkuId: work.id, name: work.name, ...defaultPainting() } : null;
}

function materialChoice(materialId: string, skus: readonly RawSku[]) {
  const activeSkus = skus.filter(({ isActive }) => isActive);
  const shown = activeSkus.length > 0 ? activeSkus : skus;
  const choice = { id: materialId, name: shown[0].modelName ?? shown[0].name, subCategory: shown[0].subCategory, isActive: activeSkus.length > 0 };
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
  const allowedIds = new Set([...rawSkus.filter(({ isActive }) => isActive).map(({ materialId }) => materialId), ...(own?.formulas.flatMap(({ materialIds }) => materialIds) ?? [])]);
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
  const checkedInput = isDraftCalculation({ formulas: Array.isArray(body?.formulas) ? body.formulas : [] }) ? readDraftCalculation(body) : readMaterialCalculation(body, nameOf);
  const invalid = (message: string) => ({ refusal: refuse(c, 400, 'invalid_calculation', message) });
  if (!body || !checkedInput.ok) return invalid(checkedInput.ok ? 'The request is not valid.' : checkedInput.message);
  const calculation = checkedInput.value;
  const work = company.works.find(({ id }) => id === calculation.workSkuId);
  if (!work) return invalid('That work SKU does not exist. Pick another one.');
  const own = company.calculations.find(({ id }) => id === ownId);
  if (own?.workSkuId !== work.id && !(await loadListedWorkIds(database(c), companyId, [work])).has(work.id)) {
    return invalid(`${work.name} is not an active in-house SKU.`);
  }
  if (own && isDraftCalculation(calculation) && !isDraftCalculation(own)) return invalid('Orders already use this formula, so it cannot go back to a draft.');
  const problem = materialRefusal(calculation, own, company.rawSkus);
  if (problem) return invalid(problem);
  return { body, calculation, work, company };
}

const toColumns = ({ measurements, formulas }: MaterialCalculation, work: WorkSku) => ({
  name: work.name, sub_categories: work.subCategory ? [work.subCategory] : [], work_sku_id: work.id, measurements, formulas,
});

const savedOf = (row: Record<string, unknown>, { works }: CompanyCalculations): SavedMaterialCalculation =>
  toSavedCalculation(toStoredCalculation(row), works);

async function takeFromOthers(c: RouteContext, companyId: number, saved: SavedMaterialCalculation, others: readonly SavedMaterialCalculation[]): Promise<{ message: string } | null> {
  const [claimed] = saved.formulas;
  const changes = others.filter((other) => other.id !== saved.id && other.workSkuId === saved.workSkuId && !isDraftCalculation(other)).flatMap(({ id, version, formulas }) => {
    const kept = formulas.map((formula) => withoutClaimed(formula, claimed));
    return JSON.stringify(kept) === JSON.stringify(formulas) ? [] : [{ id, version, formulas: kept }];
  });
  const results = await Promise.all(changes.map(({ id, version, formulas }) => scopeToCompanyId(
    c.get('supabase').from(TABLE).update({ formulas, version: version + 1 }).eq('id', id).eq('version', version), companyId,
  )));
  return results.map(({ error }: { error: { message: string } | null }) => error).find((error) => error !== null) ?? null;
}

async function answerSaved(c: RouteContext, companyId: number, row: Record<string, unknown>, company: CompanyCalculations, status: 200 | 201) {
  const calculation = savedOf(row, company);
  if (isDraftCalculation(calculation)) return c.json({ ok: true, calculation }, status);
  const failure = await takeFromOthers(c, companyId, calculation, company.calculations);
  if (failure) return c.json({ error: 'save_failed', message: 'Saved, but some SKUs are still in the other formula. Reload and save again.', detail: failure.message }, 500);
  return c.json({ ok: true, calculation }, status);
}

// The default painting formula lives only in code until something is saved, so a second formula has to store it as well.
async function keepDefaultPainting(c: RouteContext, companyId: number, { calculation, work, company }: SaveRequest): Promise<{ message: string } | null> {
  const [claimed] = calculation.formulas;
  if (isDraftCalculation(calculation) || claimed.id === DEFAULT_PAINTING_FORMULA_ID) return null;
  const unsaved = await unsavedPainting(c, companyId, company);
  if (unsaved?.workSkuId !== work.id) return null;
  const formulas = unsaved.formulas.map((formula) => withoutClaimed(formula, claimed));
  const { error } = await c.get('supabase').from(TABLE)
    .insert({ ...toColumns({ workSkuId: work.id, measurements: unsaved.measurements, formulas }, work), company_id: companyId, updated_by: c.get('houzsUser')?.id ?? null });
  return error;
}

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
  const [listedIds, subCategories] = await Promise.all([loadListedWorkIds(db, company.companyId, works), loadRawSubCategories(db)]);
  const usedIds = new Set(stored.map(({ workSkuId }) => workSkuId));
  const offered = works.filter(({ id }) => listedIds.has(id) || usedIds.has(id))
    .map(({ id, code, name }) => ({ id, code, name, isListed: listedIds.has(id) }));
  return c.json({ works: offered.sort(byName), materials: materialChoices(rawSkus, calculations), subCategories });
});

materialCalculations.post('/', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const request = await readRequest(c, company.companyId, null);
  if ('refusal' in request) return request.refusal;
  const { calculation, work } = request;
  const byUser = { company_id: company.companyId, updated_by: c.get('houzsUser')?.id ?? null };
  const failure = await keepDefaultPainting(c, company.companyId, request);
  if (failure) return saveFailed(c, failure);
  const { data, error } = await c.get('supabase').from(TABLE).insert({ ...toColumns(calculation, work), ...byUser }).select('*').single();
  if (error) return saveFailed(c, error);
  return answerSaved(c, company.companyId, data as Record<string, unknown>, request.company, 201);
});

materialCalculations.put('/:id', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const id = c.req.param('id');
  const request = await readRequest(c, company.companyId, id);
  if ('refusal' in request) return request.refusal;
  const version = Number(request.body.version);
  if (!Number.isInteger(version) || version < 1 || version >= VERSION_LIMIT) return refuse(c, 400, 'invalid_calculation', 'Send the version you opened.');
  const failure = await keepDefaultPainting(c, company.companyId, request);
  if (failure) return saveFailed(c, failure);
  const { data, error } = await scopeToCompanyId(
    c.get('supabase').from(TABLE)
      .update({ ...toColumns(request.calculation, request.work), version: version + 1, updated_at: new Date().toISOString(), updated_by: c.get('houzsUser')?.id ?? null })
      .eq('id', id).eq('version', version),
    company.companyId,
  ).select('*').maybeSingle();
  if (error) return saveFailed(c, error);
  if (!data) return refuse(c, 409, 'changed_meanwhile', 'Someone else changed or deleted this calculation. Press Cancel to load the latest.');
  return answerSaved(c, company.companyId, data as Record<string, unknown>, request.company, 200);
});

materialCalculations.delete('/:id', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const { data, error } = await scopeToCompanyId(c.get('supabase').from(TABLE).delete().eq('id', c.req.param('id')), company.companyId).select('id').maybeSingle();
  if (error) return c.json({ error: 'delete_failed', message: 'The calculation could not be deleted. Try again.', detail: error.message }, 500);
  return data ? c.json({ ok: true }) : refuse(c, 404, 'not_found', 'That calculation does not exist.');
});
