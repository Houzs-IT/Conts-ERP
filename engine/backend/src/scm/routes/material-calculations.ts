import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { requireActiveCompanyId, scopeToCompanyId } from '../lib/companyScope';
import { canWriteScmConfig } from '../lib/houzs-perms';
import { readMaterialCalculation } from '../lib/material-calculation';
import { supabaseAuth } from '../middleware/auth';
import type { MaterialCalculation, MaterialFormula, SavedMaterialCalculation } from '../shared/material-formula';

type RouteContext = Context<{ Bindings: Env; Variables: Variables }>;
interface CalculationRow extends Pick<MaterialCalculation, 'name' | 'measurements'> {
  id: string; sub_categories: string[]; formulas: unknown[]; version: number;
}

const TABLE = 'material_calculations';
const COLUMNS = 'id, name, sub_categories, measurements, formulas, version';
const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const VERSION_LIMIT = 2_147_483_647;
const UNIQUE_VIOLATION = '23505';

const isCurrentFormula = (formula: unknown): formula is MaterialFormula => typeof formula === 'object' && formula !== null && 'parts' in formula && 'subCategories' in formula;
const toCalculation = ({ sub_categories: subCategories, formulas, ...row }: CalculationRow): SavedMaterialCalculation => ({ ...row, subCategories, formulas: formulas.filter(isCurrentFormula) });
const toColumns = ({ subCategories, ...calculation }: MaterialCalculation) => ({ ...calculation, sub_categories: subCategories });

const refuse = (c: RouteContext, status: 400 | 403 | 404 | 409, error: string, message: string) => c.json({ error, message }, status);
const saveFailed = (c: RouteContext, failure: { code?: string; message: string }) => (failure.code === UNIQUE_VIOLATION
  ? refuse(c, 409, 'name_taken', 'There is already a selection with this name.')
  : c.json({ error: 'save_failed', message: 'The selection could not be saved. Try again.', detail: failure.message }, 500));

async function loadCalculations(c: RouteContext, companyId: number): Promise<SavedMaterialCalculation[]> {
  const { data, error } = await scopeToCompanyId(c.get('supabase').from(TABLE).select(COLUMNS), companyId).order('name');
  if (error) throw new Error(`raw material formulas could not be read: ${error.message}`);
  return (data as CalculationRow[]).map(toCalculation);
}

async function readRequest(c: RouteContext, companyId: number, ownId: string | null): Promise<{ body: Record<string, unknown>; calculation: MaterialCalculation } | { refusal: Response }> {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  const checkedInput = readMaterialCalculation(body);
  if (!body || !checkedInput.ok) return { refusal: refuse(c, 400, 'invalid_calculation', checkedInput.ok ? 'The request is not valid.' : checkedInput.message) };
  const calculation = checkedInput.value;
  const others = (await loadCalculations(c, companyId)).filter(({ id }) => id !== ownId);
  for (const other of others) {
    const sharedSubCategory = other.subCategories.find((code) => calculation.subCategories.includes(code));
    if (sharedSubCategory) return { refusal: refuse(c, 409, 'sub_category_taken', `The ${other.name} selection already uses this work. Pick another one.`) };
  }
  return { body, calculation };
}

export const materialCalculations = new Hono<{ Bindings: Env; Variables: Variables }>();
materialCalculations.use('*', supabaseAuth);
materialCalculations.use('*', async (c, next) => {
  if (c.req.method !== 'GET' && !canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the calculations.');
  const id = c.req.path.split('/').at(-1) ?? '';
  if (['PUT', 'DELETE'].includes(c.req.method) && !UUID_PATTERN.test(id)) return refuse(c, 404, 'not_found', 'That selection does not exist.');
  await next();
});

materialCalculations.get('/', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  return c.json({ calculations: await loadCalculations(c, company.companyId), canEdit: canWriteScmConfig(c) });
});

materialCalculations.post('/', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const request = await readRequest(c, company.companyId, null);
  if ('refusal' in request) return request.refusal;
  const { data, error } = await c.get('supabase').from(TABLE)
    .insert({ ...toColumns(request.calculation), company_id: company.companyId, updated_by: c.get('houzsUser')?.id ?? null }).select(COLUMNS).single();
  if (error) return saveFailed(c, error);
  return c.json({ ok: true, calculation: toCalculation(data as CalculationRow) }, 201);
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
      .update({ ...toColumns(request.calculation), version: version + 1, updated_at: new Date().toISOString(), updated_by: c.get('houzsUser')?.id ?? null })
      .eq('id', id).eq('version', version),
    company.companyId,
  ).select(COLUMNS).maybeSingle();
  if (error) return saveFailed(c, error);
  if (!data) return refuse(c, 409, 'changed_meanwhile', 'Someone else changed or deleted this selection. Press Cancel to load the latest.');
  return c.json({ ok: true, calculation: toCalculation(data as CalculationRow) });
});

materialCalculations.delete('/:id', async (c) => {
  const company = requireActiveCompanyId(c);
  if (!company.ok) return c.json(company.refusal, 409);
  const { data, error } = await scopeToCompanyId(c.get('supabase').from(TABLE).delete().eq('id', c.req.param('id')), company.companyId).select('id').maybeSingle();
  if (error) return c.json({ error: 'delete_failed', message: 'The selection could not be deleted. Try again.', detail: error.message }, 500);
  return data ? c.json({ ok: true }) : refuse(c, 404, 'not_found', 'That selection does not exist.');
});
