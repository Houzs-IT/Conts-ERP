// ----------------------------------------------------------------------------
// /api/scm/renovation-catalog — the renovation catalog's sub-categories, edited
// from Products > SKU Master > Sub-categories (Conts, 2026-10-15).
//
// Reads the two tables of migration 0061. Groups are renamed, reordered and hidden
// here (migration 0348), but a new one is born under Accounting > Item Groups
// (accounting-item-groups.ts), which extends the category enum and adds it to this
// list. Sub-categories can be added, renamed, reordered
// and hidden, and deleted while nothing stores the code (SUB_CATEGORY_USES).
// A WORKS sub-category is a site trade; one added here gets its task laid
// out after the built-in trade order. The site-trade services under SERVICE stay
// fixed (isFixedSub). The list is shared by every company, like the table.
// Writes need the same permission as editing a SKU (canWriteScmConfig).
//
// Units (migration 0118) are edited here too. A unit's code is what prints and
// what an import sheet names, and its measure flag decides whether a line asks
// for a length or area, so both are fixed once added. The eight built-in units
// can be hidden but not deleted (code falls back to them); UNIT and FT, the
// fallbacks themselves, cannot be hidden. An added unit can be deleted while no
// SKU and no document line uses it.
// ----------------------------------------------------------------------------
import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { canWriteScmConfig } from '../lib/houzs-perms';
import type { Env, Variables } from '../env';
import {
  CATALOG_GROUPS,
  isCatalogGroup,
  isFixedSub,
  subCategoryCodeOf,
  type CatalogGroup,
  type SubCategoryDef,
  type UomDef,
} from '../shared/renovation-catalog';
import { taskCategoryDef } from '../shared/renovation-stages';
import { renoDbOf, sqlFor, type RenoDb } from '../lib/renovation-db';

type C = Context<{ Bindings: Env; Variables: Variables }>;
type Sb = Variables['supabase'];

type SubRow = { group_code: string; code: string; label: string; sort_order: number; legacy_categories: string[] | null; active: boolean };

const toDef = (r: SubRow): SubCategoryDef => ({
  group: r.group_code as CatalogGroup,
  code: r.code,
  label: r.label,
  sort: r.sort_order,
  legacy: r.legacy_categories ?? [],
  active: r.active,
});

/** The master list of categories (groups). */
export async function loadCategoryGroups(sb: Sb): Promise<Array<{ code: string; label: string }>> {
  const { data, error } = await sb.from('product_category_groups').select('code, label').order('sort_order');
  if (error) throw new Error(`categories could not be read: ${error.message}`);
  return (data ?? []) as Array<{ code: string; label: string }>;
}

/** Every sub-category in the database, hidden ones included (a SKU may still carry one). */
export async function loadSubCategories(sb: Sb): Promise<SubCategoryDef[]> {
  const { data, error } = await sb
    .from('product_sub_categories')
    .select('group_code, code, label, sort_order, legacy_categories, active')
    .order('group_code')
    .order('sort_order');
  if (error) throw new Error(`sub-categories could not be read: ${error.message}`);
  return ((data ?? []) as SubRow[]).map(toDef);
}

type UomRow = { code: string; label: string; print_label: string; measure: boolean; builtin: boolean; sort_order: number; active: boolean };

const toUom = (r: UomRow): UomDef => ({
  code: r.code,
  label: r.label,
  printLabel: r.print_label,
  measure: r.measure,
  builtin: r.builtin,
  sort: r.sort_order,
  active: r.active,
});

const UOM_COLS = 'code, label, print_label, measure, builtin, sort_order, active';

/** Every unit in the database, hidden ones included (a SKU or line may still carry one). */
export async function loadUoms(sb: Sb): Promise<UomDef[]> {
  const { data, error } = await sb.from('product_uoms').select(UOM_COLS).order('sort_order');
  if (error) throw new Error(`units could not be read: ${error.message}`);
  return ((data ?? []) as UomRow[]).map(toUom);
}

/** The same list for the document routes, which talk SQL. */
export async function loadUomsSql(db: RenoDb): Promise<UomDef[]> {
  return (await db.q<UomRow>(`select ${UOM_COLS} from scm.product_uoms order by sort_order`)).map(toUom);
}

/* Code fallbacks: a SKU with no unit is UNIT, a measured line with no unit is FT. */
const UNHIDEABLE_UOMS = ['UNIT', 'FT'];

export const renovationCatalogSettings = new Hono<{ Bindings: Env; Variables: Variables }>();
renovationCatalogSettings.use('*', supabaseAuth);

const refuse = (c: C, status: 400 | 403 | 404 | 409, error: string, message: string) => c.json({ error, message }, status);

async function body(c: C): Promise<Record<string, unknown> | null> {
  try { return (await c.req.json()) as Record<string, unknown>; } catch { return null; }
}

const cleanLabel = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  return s && s.length <= 60 ? s : null;
};

interface CodeUse { table: string; column: string; one: string; many: string }

const SUB_CATEGORY_USES: readonly CodeUse[] = [
  { table: 'scm.mfg_products', column: 'sub_category', one: 'SKU', many: 'SKUs' },
  { table: 'scm.purchase_order_items', column: 'sub_category', one: 'purchase order line', many: 'purchase order lines' },
  { table: 'scm.grn_items', column: 'sub_category', one: 'goods received line', many: 'goods received lines' },
  { table: 'scm.production_order_items', column: 'sub_category', one: 'production line', many: 'production lines' },
  { table: 'public.project_procurement_dates', column: 'sub_code', one: 'project date', many: 'project dates' },
  { table: 'public.project_trade_tasks', column: 'trade_code', one: 'site task', many: 'site tasks' },
  { table: 'public.project_task_categories', column: 'trade_code', one: 'site task type', many: 'site task types' },
  { table: 'scm.acc_sub_category_accounts', column: 'sub_category_code', one: 'account setting', many: 'account settings' },
  { table: '(select jsonb_array_elements_text(sub_categories) as code from scm.material_calculations) as calculation_works', column: 'code', one: 'calculation', many: 'calculations' },
  {
    table: `(select jsonb_array_elements_text(coalesce(formula->'subCategories', '[]'::jsonb)) as code
              from scm.material_calculations cross join lateral jsonb_array_elements(formulas) as formula) as calculation_materials`,
    column: 'code', one: 'calculation formula', many: 'calculation formulas',
  },
];

const SUB_CATEGORY_USES_SQL = `${SUB_CATEGORY_USES
  .map((use, useIndex) => `select ${use.column} as code, ${useIndex} as use_index, count(*)::int as uses from ${use.table} where ${use.column} is not null group by ${use.column}`)
  .join(' union all ')} order by use_index`;

async function loadSubCategoryUses(env: Env): Promise<Map<string, string[]>> {
  const sql = sqlFor(env);
  if (!sql) throw new Error('what uses the sub-categories could not be read: no database connection');
  const rows = await renoDbOf(sql).q<{ code: string; use_index: number; uses: number }>(SUB_CATEGORY_USES_SQL);
  const usesByCode = new Map<string, string[]>();
  for (const { code, use_index: useIndex, uses } of rows) {
    const { one, many } = SUB_CATEGORY_USES[useIndex];
    usesByCode.set(code, [...(usesByCode.get(code) ?? []), `${uses} ${uses === 1 ? one : many}`]);
  }
  return usesByCode;
}

interface DeleteBlock { status: 400 | 409; error: string; message: string; rowText: string }

function subCategoryDeleteBlock(target: SubCategoryDef, all: readonly SubCategoryDef[], uses: readonly string[]): DeleteBlock | null {
  const usedBy = uses.join(', ');
  if (isFixedSub(target.group, target.code)) {
    return { status: 400, error: 'group_fixed', message: `"${target.label}" works as a site trade and cannot be deleted.`, rowText: 'Fixed site trade' };
  }
  if (usedBy) return { status: 409, error: 'in_use', message: `"${target.label}" cannot be deleted. It is used by ${usedBy}.`, rowText: `Used by ${usedBy}` };
  const olderCategories = (target.legacy ?? []).join(', ');
  if (olderCategories) {
    return { status: 400, error: 'legacy_mapped', message: `"${target.label}" holds the older ${olderCategories} SKUs and cannot be deleted.`, rowText: `Kept for older ${olderCategories} SKUs` };
  }
  const hasOtherShown = all.some((s) => s.group === target.group && s.active !== false && s.code !== target.code);
  if (target.active !== false && !hasOtherShown) {
    return { status: 400, error: 'last_one', message: 'A group needs at least one sub-category to pick.', rowText: 'Empty, but the group needs one to pick' };
  }
  return null;
}

interface GroupRow { code: string; label: string; sort_order: number; active?: boolean }

/* select('*'): `active` arrives with migration 0348; before it every group reads as shown. */
async function loadGroupRows(sb: Sb): Promise<Array<Required<GroupRow>>> {
  const { data, error } = await sb.from('product_category_groups').select('*').order('sort_order');
  if (error) throw new Error(`categories could not be read: ${error.message}`);
  return ((data ?? []) as GroupRow[]).map(({ code, label, sort_order, active }) => ({ code, label, sort_order, active: active !== false }));
}

renovationCatalogSettings.get('/', async (c) => {
  const sb = c.get('supabase');
  try {
    const [groups, subCategories, uoms] = await Promise.all([loadGroupRows(sb), loadSubCategories(sb), loadUoms(sb)]);
    return c.json({ groups, subCategories, uoms, canEdit: canWriteScmConfig(c) });
  } catch (e) {
    return c.json({ error: 'load_failed', message: (e as Error).message }, 500);
  }
});

/* Groups are renamed, reordered and hidden here, never added or deleted: a new group needs its accounts, so it is
   born under Accounting > Item Groups, and SKUs, documents and accounting keep the code of a hidden one. */
renovationCatalogSettings.patch('/groups/:code', async (c) => {
  if (!canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the catalog.');
  const b = await body(c);
  if (!b) return refuse(c, 400, 'invalid_json', 'The request body is not valid JSON.');
  const code = String(c.req.param('code') ?? '').toUpperCase();
  const sb = c.get('supabase');
  let all: Array<Required<GroupRow>>;
  try { all = await loadGroupRows(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  const cur = all.find((g) => g.code === code);
  if (!cur) return refuse(c, 404, 'not_found', 'That group does not exist.');

  const patch: Record<string, unknown> = {};
  if (b.label !== undefined) {
    const label = cleanLabel(b.label);
    if (!label) return refuse(c, 400, 'invalid_label', 'Type a name of up to 60 characters.');
    const lower = label.toLowerCase();
    if (all.some((g) => g.code !== code && g.label.toLowerCase() === lower)) return refuse(c, 409, 'label_taken', `"${label}" is already a group.`);
    patch.label = label;
  }
  if (b.sortOrder !== undefined) {
    const n = Number(b.sortOrder);
    if (!Number.isInteger(n) || n < 0 || n > 100000) return refuse(c, 400, 'invalid_sort', 'The order must be a whole number.');
    patch.sort_order = n;
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') return refuse(c, 400, 'invalid_active', 'active must be true or false.');
    if (!b.active && all.filter((g) => g.active && g.code !== code).length === 0) return refuse(c, 400, 'last_one', 'At least one group must stay shown.');
    patch.active = b.active;
  }
  if (Object.keys(patch).length === 0) return refuse(c, 400, 'nothing_to_change', 'Nothing to change.');
  const { data: saved, error } = await sb.from('product_category_groups').update(patch).eq('code', code).select('code').maybeSingle();
  if (error) return c.json({ error: 'save_failed', message: error.message }, 500);
  if (!saved) return c.json({ error: 'save_failed', message: 'The group was not saved: no row was changed.' }, 500);
  return c.json({ ok: true });
});

renovationCatalogSettings.post('/sub-categories', async (c) => {
  if (!canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the catalog.');
  const b = await body(c);
  if (!b) return refuse(c, 400, 'invalid_json', 'The request body is not valid JSON.');
  const group = String(b.group ?? '').toUpperCase();
  const sb = c.get('supabase');
  let groups: Array<{ code: string; label: string }>;
  try { groups = await loadCategoryGroups(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  if (!isCatalogGroup(group) && !groups.some((g) => g.code === group)) return refuse(c, 400, 'invalid_group', 'Pick a group.');
  const label = cleanLabel(b.label);
  if (!label) return refuse(c, 400, 'invalid_label', 'Type a name of up to 60 characters.');
  const code = subCategoryCodeOf(label);
  if (code.length < 2 || !/^[A-Z]/.test(code)) return refuse(c, 400, 'invalid_label', 'The name needs to start with a letter.');
  /* A code that is also a category (SOFA, SERVICE, ...) would read as a legacy category on import. */
  if ((CATALOG_GROUPS as readonly string[]).includes(code) || groups.some((g) => g.code === code)) return refuse(c, 409, 'code_taken', `"${label}" is already a group name.`);
  const taskCategory = group === 'WORKS' ? taskCategoryDef(code) : null;
  if (taskCategory) return refuse(c, 409, 'task_category_taken', `"${label}" is already the site task "${taskCategory.label}". Pick another name for the trade.`);

  let all: SubCategoryDef[];
  try { all = await loadSubCategories(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  const lower = label.toLowerCase();
  const clash = all.find((s) => s.code === code || s.legacy?.includes(code) || (s.group === group && s.label.toLowerCase() === lower));
  if (clash) {
    return refuse(c, 409, 'code_taken', clash.active === false
      ? `"${clash.label}" already exists but is hidden. Show it instead.`
      : `"${clash.label}" already exists${clash.group === group ? '' : ' in another group'}.`);
  }
  const sort = Math.max(0, ...all.filter((s) => s.group === group).map((s) => s.sort)) + 10;
  const { error } = await sb.from('product_sub_categories').insert({ group_code: group, code, label, sort_order: sort, active: true });
  if (error) {
    if (error.code === '23505') return refuse(c, 409, 'code_taken', `"${label}" already exists.`);
    return c.json({ error: 'save_failed', message: error.message }, 500);
  }
  return c.json({ ok: true, code }, 201);
});

renovationCatalogSettings.patch('/sub-categories/:code', async (c) => {
  if (!canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the catalog.');
  const b = await body(c);
  if (!b) return refuse(c, 400, 'invalid_json', 'The request body is not valid JSON.');
  const code = String(c.req.param('code') ?? '').toUpperCase();
  const sb = c.get('supabase');
  let all: SubCategoryDef[];
  try { all = await loadSubCategories(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  const cur = all.find((s) => s.code === code);
  if (!cur) return refuse(c, 404, 'not_found', 'That sub-category does not exist.');
  if (isFixedSub(cur.group, cur.code)) return refuse(c, 400, 'group_fixed', `"${cur.label}" works as a site trade and cannot be changed here.`);

  const patch: Record<string, unknown> = {};
  if (b.label !== undefined) {
    const label = cleanLabel(b.label);
    if (!label) return refuse(c, 400, 'invalid_label', 'Type a name of up to 60 characters.');
    const lower = label.toLowerCase();
    if (all.some((s) => s.code !== code && s.group === cur.group && s.label.toLowerCase() === lower)) {
      return refuse(c, 409, 'label_taken', `"${label}" already exists in this group.`);
    }
    patch.label = label;
  }
  if (b.sortOrder !== undefined) {
    const n = Number(b.sortOrder);
    if (!Number.isInteger(n) || n < 0 || n > 100000) return refuse(c, 400, 'invalid_sort', 'The order must be a whole number.');
    patch.sort_order = n;
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') return refuse(c, 400, 'invalid_active', 'active must be true or false.');
    /* Old Houzs categories (SOFA, BEDLINES, ...) map to their sub-category through this row. */
    if (!b.active && (cur.legacy?.length ?? 0) > 0) {
      return refuse(c, 400, 'legacy_mapped', `"${cur.label}" holds the older ${cur.legacy!.join(', ')} SKUs and cannot be hidden.`);
    }
    if (!b.active && all.filter((s) => s.group === cur.group && s.active !== false && s.code !== code).length === 0) {
      return refuse(c, 400, 'last_one', 'A group needs at least one sub-category to pick.');
    }
    patch.active = b.active;
  }
  if (Object.keys(patch).length === 0) return refuse(c, 400, 'nothing_to_change', 'Nothing to change.');
  const { error } = await sb.from('product_sub_categories').update(patch).eq('code', code);
  if (error) return c.json({ error: 'save_failed', message: error.message }, 500);
  return c.json({ ok: true });
});

renovationCatalogSettings.get('/sub-categories/uses', async (context) => {
  if (!canWriteScmConfig(context)) return refuse(context, 403, 'forbidden', 'You cannot change the catalog.');
  try {
    const [all, usesByCode] = await Promise.all([loadSubCategories(context.get('supabase')), loadSubCategoryUses(context.env)]);
    const uses = Object.fromEntries(all.map((subCategory) => {
      const block = subCategoryDeleteBlock(subCategory, all, usesByCode.get(subCategory.code) ?? []);
      return [subCategory.code, { text: block?.rowText ?? 'Empty', canDelete: block === null }];
    }));
    return context.json({ uses });
  } catch (loadError) {
    return context.json({ error: 'load_failed', message: (loadError as Error).message }, 500);
  }
});

renovationCatalogSettings.delete('/sub-categories/:code', async (context) => {
  if (!canWriteScmConfig(context)) return refuse(context, 403, 'forbidden', 'You cannot change the catalog.');
  const code = context.req.param('code').toUpperCase();
  const sb = context.get('supabase');
  let all: SubCategoryDef[];
  let usesByCode: Map<string, string[]>;
  try {
    [all, usesByCode] = await Promise.all([loadSubCategories(sb), loadSubCategoryUses(context.env)]);
  } catch (loadError) {
    return context.json({ error: 'load_failed', message: (loadError as Error).message }, 500);
  }
  const target = all.find((s) => s.code === code);
  if (!target) return refuse(context, 404, 'not_found', 'That sub-category does not exist.');
  const block = subCategoryDeleteBlock(target, all, usesByCode.get(code) ?? []);
  if (block) return refuse(context, block.status, block.error, block.message);

  const { error } = await sb.from('product_sub_categories').delete().eq('code', code);
  if (error) {
    if (error.code === '23503') return refuse(context, 409, 'in_use', `"${target.label}" cannot be deleted. Something started using it just now.`);
    return context.json({ error: 'save_failed', message: error.message }, 500);
  }
  return context.json({ ok: true });
});

const cleanUomCode = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z][A-Z0-9]{0,7}$/.test(s) ? s : null;
};

renovationCatalogSettings.post('/uoms', async (c) => {
  if (!canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the catalog.');
  const b = await body(c);
  if (!b) return refuse(c, 400, 'invalid_json', 'The request body is not valid JSON.');
  const code = cleanUomCode(b.code);
  if (!code) return refuse(c, 400, 'invalid_code', 'The short code is 1 to 8 letters or digits and starts with a letter, e.g. M or BOX.');
  const label = cleanLabel(b.label);
  if (!label) return refuse(c, 400, 'invalid_label', 'Type a name of up to 60 characters.');
  if (b.measure !== undefined && typeof b.measure !== 'boolean') return refuse(c, 400, 'invalid_measure', 'measure must be true or false.');

  const sb = c.get('supabase');
  let all: UomDef[];
  try { all = await loadUoms(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  const lower = label.toLowerCase();
  const clash = all.find((u) => u.code === code || u.printLabel === code || u.label.toLowerCase() === lower);
  if (clash) {
    return refuse(c, 409, 'code_taken', clash.active === false
      ? `"${clash.label}" (${clash.printLabel}) already exists but is hidden. Show it instead.`
      : `"${clash.label}" (${clash.printLabel}) already exists.`);
  }
  const sort = Math.max(0, ...all.map((u) => u.sort ?? 0)) + 10;
  const { error } = await sb.from('product_uoms').insert({ code, label, print_label: code, measure: b.measure === true, builtin: false, sort_order: sort, active: true });
  if (error) {
    if (error.code === '23505') return refuse(c, 409, 'code_taken', `${code} already exists.`);
    return c.json({ error: 'save_failed', message: error.message }, 500);
  }
  return c.json({ ok: true, code }, 201);
});

renovationCatalogSettings.patch('/uoms/:code', async (c) => {
  if (!canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the catalog.');
  const b = await body(c);
  if (!b) return refuse(c, 400, 'invalid_json', 'The request body is not valid JSON.');
  const code = String(c.req.param('code') ?? '').toUpperCase();
  if (b.code !== undefined || b.measure !== undefined) {
    return refuse(c, 400, 'fixed_field', 'The short code and whether a unit is a measurement cannot change. Add a new unit instead.');
  }
  const sb = c.get('supabase');
  let all: UomDef[];
  try { all = await loadUoms(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  const cur = all.find((u) => u.code === code);
  if (!cur) return refuse(c, 404, 'not_found', 'That unit does not exist.');

  const patch: Record<string, unknown> = {};
  if (b.label !== undefined) {
    const label = cleanLabel(b.label);
    if (!label) return refuse(c, 400, 'invalid_label', 'Type a name of up to 60 characters.');
    const lower = label.toLowerCase();
    if (all.some((u) => u.code !== code && u.label.toLowerCase() === lower)) return refuse(c, 409, 'label_taken', `"${label}" already exists.`);
    patch.label = label;
  }
  /* What prints beside the qty on quotations and orders (owner, 24 Dec 2026: the wording is edited here, not on each
     order). The code itself stays, so saved lines keep their unit. */
  if (b.printLabel !== undefined) {
    const printLabel = typeof b.printLabel === 'string' ? b.printLabel.trim().replace(/\s+/g, ' ') : '';
    if (!printLabel || printLabel.length > 12) return refuse(c, 400, 'invalid_print_label', 'Type the printed word, up to 12 characters.');
    patch.print_label = printLabel;
  }
  if (b.sortOrder !== undefined) {
    const n = Number(b.sortOrder);
    if (!Number.isInteger(n) || n < 0 || n > 100000) return refuse(c, 400, 'invalid_sort', 'The order must be a whole number.');
    patch.sort_order = n;
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') return refuse(c, 400, 'invalid_active', 'active must be true or false.');
    if (!b.active && UNHIDEABLE_UOMS.includes(code)) return refuse(c, 400, 'fallback_unit', `${cur.label} is the unit the system falls back to, so it cannot be hidden.`);
    patch.active = b.active;
  }
  if (Object.keys(patch).length === 0) return refuse(c, 400, 'nothing_to_change', 'Nothing to change.');
  const { error } = await sb.from('product_uoms').update(patch).eq('code', code);
  if (error) return c.json({ error: 'save_failed', message: error.message }, 500);
  return c.json({ ok: true });
});

renovationCatalogSettings.delete('/uoms/:code', async (c) => {
  if (!canWriteScmConfig(c)) return refuse(c, 403, 'forbidden', 'You cannot change the catalog.');
  const code = String(c.req.param('code') ?? '').toUpperCase();
  const sb = c.get('supabase');
  let all: UomDef[];
  try { all = await loadUoms(sb); } catch (e) { return c.json({ error: 'load_failed', message: (e as Error).message }, 500); }
  const cur = all.find((u) => u.code === code);
  if (!cur) return refuse(c, 404, 'not_found', 'That unit does not exist.');
  if (cur.builtin) return refuse(c, 400, 'builtin_unit', `${cur.label} is a built-in unit. Hide it instead.`);

  /* Every company's SKUs count, the list is shared. A measured line keeps its unit in measure_uom. */
  const used = async (table: string, col: string) => {
    const { count, error } = await sb.from(table).select(col, { count: 'exact', head: true }).eq(col, code);
    if (error) throw new Error(`${table} could not be read: ${error.message}`);
    return count ?? 0;
  };
  let skus: number;
  let lines: number;
  try {
    skus = await used('mfg_products', 'uom');
    lines = (await used('reno_doc_lines', 'uom')) + (await used('reno_doc_lines', 'measure_uom'));
  } catch (e) {
    return c.json({ error: 'load_failed', message: (e as Error).message }, 500);
  }
  if (skus > 0 || lines > 0) {
    const what = [skus > 0 ? `${skus} SKU${skus === 1 ? '' : 's'}` : '', lines > 0 ? `${lines} document line${lines === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    return refuse(c, 409, 'in_use', `${cur.label} is used by ${what}, so it can only be hidden.`);
  }
  const { error } = await sb.from('product_uoms').delete().eq('code', code);
  if (error) {
    if (error.code === '23503') return refuse(c, 409, 'in_use', `${cur.label} is still used by a SKU, so it can only be hidden.`);
    return c.json({ error: 'save_failed', message: error.message }, 500);
  }
  return c.json({ ok: true });
});
