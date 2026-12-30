// Conts only (not part of Houzs's code): sub-departments (SOP 1.1; chew 4 Nov 2026; spec
// docs/superpowers/specs/2026-11-04-sub-departments-design.md). Each ledger line names a sub-department under its
// department; `department` stays on every line, `sub_department_id` sits beside it. A line with none reads as its
// department's built-in row: Rental (general), Renovation (Dream Crafter), Company. Finance keeps the list
// (scm.acc_sub_departments, migration 0207) on Ledger setup.
import { DEPARTMENTS, isDepartment, type Department } from '../acc/rules';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

export type FixedKey = 'rental_general' | 'dreamcrafter' | 'theconts' | 'company';
export type SubDepartment = {
  id: string; department: Department; name: string; fixedKey: FixedKey | null; staffDepartmentId: string | null; active: boolean; sort: number; renoReview: boolean;
};
export type RenoKind = 'RENOVATION' | 'INHOUSE_RENOVATION';
export const UNDEFINED_COLUMN = '42703';

/** The built-in row each department's lines without a sub-department read as. */
const DEFAULT_KEY: Record<Department, FixedKey> = { rental: 'rental_general', supply: 'dreamcrafter', shared: 'company' };
/** The brand a renovation sub-department stands for (SOP 2.1: Dream Crafter is renovation, The Conts inhouse). */
export const RENO_KIND_OF: Partial<Record<FixedKey, RenoKind>> = { dreamcrafter: 'RENOVATION', theconts: 'INHOUSE_RENOVATION' };

/** The company's list, retired rows included: by department (Rental, Renovation, Company), then order, then name. */
export async function loadSubDepartments(sb: Db, companyId: number): Promise<{ ok: true; list: SubDepartment[] } | { ok: false; error: string }> {
  const cols = 'id, department, name, fixed_key, staff_department_id, active, sort';
  let { data, error } = await sb.from('acc_sub_departments').select(`${cols}, reno_review`).eq('company_id', companyId);
  /* Before migration 0379 runs the column is missing (42703): read the list without it, so nothing waits for review yet. */
  if (error?.code === UNDEFINED_COLUMN) ({ data, error } = await sb.from('acc_sub_departments').select(cols).eq('company_id', companyId));
  if (error) return { ok: false, error: error.message };
  const list = ((data ?? []) as Array<Record<string, any>>).filter((r) => isDepartment(r.department)).map((r): SubDepartment => ({
    id: String(r.id), department: r.department as Department, name: String(r.name), fixedKey: (r.fixed_key ?? null) as FixedKey | null,
    staffDepartmentId: r.staff_department_id != null ? String(r.staff_department_id) : null, active: r.active !== false, sort: Number(r.sort ?? 0), renoReview: r.reno_review === true,
  }));
  const order = (d: Department) => DEPARTMENTS.indexOf(d);
  list.sort((a, b) => order(a.department) - order(b.department) || a.sort - b.sort || a.name.localeCompare(b.name));
  return { ok: true, list };
}

/** Does any line sit on a sub-department flagged for Reno review? A list that cannot be read counts as none. */
export async function needsRenoReview(sb: Db, companyId: number, lines: Array<{ sub_department_id?: string | null }>): Promise<boolean> {
  const loaded = await loadSubDepartments(sb, companyId);
  if (!loaded.ok) return false;
  const flagged = new Set(loaded.list.filter((s) => s.renoReview).map((s) => s.id));
  return lines.some((l) => l.sub_department_id != null && flagged.has(l.sub_department_id));
}

/** Is it the row a line naming no sub-department reads as (Rental (general), Renovation (Dream Crafter), Company)? */
export const isDepartmentDefault = (s: Pick<SubDepartment, 'department' | 'fixedKey'>): boolean => s.fixedKey === DEFAULT_KEY[s.department];

/** A department's built-in row. Seeded for every company (0207); its absence is a broken install, not a choice. */
export function defaultSubDepartment(list: readonly SubDepartment[], department: Department): SubDepartment {
  const s = list.find((x) => x.fixedKey === DEFAULT_KEY[department]);
  if (!s) throw new Error(`No built-in sub-department for ${department}: migration 0207 not applied?`);
  return s;
}

/** A Rental team by its name: an active one before a retired one, then the list's order. The Profit and loss page's
    Cleaning and Maintenance views find theirs the same way (engine/frontend/src/conts/profitAndLossData.ts teamOf). */
const rentalTeam = (list: readonly SubDepartment[], name: RegExp): SubDepartment | null =>
  list.filter((s) => s.department === 'rental' && !s.fixedKey && name.test(s.name)).sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort)[0] ?? null;
/** The ledger's Cleaning sub-department: cleaning billed to an outside client books its income to it (scm/lib/post-si-revenue). */
export const cleaningTeam = (list: readonly SubDepartment[]): SubDepartment | null => rentalTeam(list, /\bclean/i);
/** The ledger's Maintenance sub-department. */
export const maintenanceTeam = (list: readonly SubDepartment[]): SubDepartment | null => rentalTeam(list, /\bmainten/i);

/** The product group of cleaning billed to an outside client (conts/cleaning-billing). */
export const CLEANING_GROUP = 'CLEANING';
/** The one customer every outside cleaning client is, AutoCount's 300-C002 CLEANING CUSTOMER (conts/cleaning-billing). */
export const CLEANING_DEBTOR = '300-C002';

/** The department a product group's sales belong to: the invoice's income, its customer line and the payments on it.
    Cleaning is Rental's (owner, 19 Dec 2026), as AutoCount's cleaning invoices are; every other group names none and
    reads as Supply chain. */
export const salesDepartment = (group: string | null | undefined): Department | null =>
  (String(group ?? '').trim().toUpperCase() === CLEANING_GROUP ? 'rental' : null);

type LineSub = { ok: true; department: Department; subDepartmentId: string | null }
  | { ok: false; error: 'sub_department_invalid' | 'sub_department_mismatch'; message: string };

/** A line's department and sub-department as saved. The sub-department, when named, decides the department; none keeps
    the department sent (an older caller). `saved`: the line's own sub-department, kept even after it was retired. */
export function resolveLineSub(list: readonly SubDepartment[], line: { department?: unknown; subDepartmentId?: unknown }, opts: { saved?: string | null } = {}): LineSub {
  const id = line.subDepartmentId == null || line.subDepartmentId === '' ? null : String(line.subDepartmentId);
  if (id == null) {
    if (line.department != null && line.department !== '' && !isDepartment(line.department)) {
      return { ok: false, error: 'sub_department_invalid', message: 'The department must be rental, supply or shared.' };
    }
    return { ok: true, department: isDepartment(line.department) ? line.department : 'supply', subDepartmentId: null };
  }
  const s = list.find((x) => x.id === id);
  if (!s || (!s.active && opts.saved !== id)) return { ok: false, error: 'sub_department_invalid', message: 'Choose a department from the list.' };
  return { ok: true, department: s.department, subDepartmentId: s.id };
}

const knownKind = (k: unknown): RenoKind | null => (k === 'RENOVATION' || k === 'INHOUSE_RENOVATION' ? k : null);

/** The company's brands' kinds, by brand name (public.project_brands; SOP 2.1). */
export async function loadBrandKinds(sb: Db, companyId: number): Promise<Map<string, RenoKind | null>> {
  const { data } = await sb.schema('public').from('project_brands').select('name, finance_kind').eq('company_id', companyId);
  return new Map(((data ?? []) as Array<{ name: string; finance_kind: string | null }>).map((b) => [b.name, knownKind(b.finance_kind)]));
}

/** A project's brand (SOP 2.1): its own kind, else its brand's, else renovation (Dream Crafter). */
export const renoKindOf = (p: { finance_kind?: string | null; brand?: string | null }, brandKinds: ReadonlyMap<string, RenoKind | null>): RenoKind =>
  knownKind(p.finance_kind) ?? (p.brand ? brandKinds.get(p.brand) ?? null : null) ?? 'RENOVATION';

/** Each project's brand, for the projects named. */
export async function projectRenoKind(sb: Db, companyId: number, projectIds: number[]): Promise<Map<number, RenoKind>> {
  const out = new Map<number, RenoKind>();
  const ids = [...new Set(projectIds)];
  if (ids.length === 0) return out;
  const { data } = await sb.schema('public').from('projects').select('id, finance_kind, brand').eq('company_id', companyId).in('id', ids);
  const brandKinds = await loadBrandKinds(sb, companyId);
  for (const p of (data ?? []) as Array<{ id: number; finance_kind: string | null; brand: string | null }>) out.set(Number(p.id), renoKindOf(p, brandKinds));
  return out;
}

/** The sub-department a person's (or a float's) staff department defaults to; none mapped → `fallback`'s built-in row. */
export function subForStaffDepartment(list: readonly SubDepartment[], staffDepartmentId: string | null, fallback: Department): SubDepartment {
  const mapped = staffDepartmentId ? list.find((s) => s.active && s.staffDepartmentId === staffDepartmentId) : undefined;
  return mapped ?? defaultSubDepartment(list, fallback);
}

type LinesSub = { ok: true; lines: Array<{ department: Department; subDepartmentId: string } | null>; list: SubDepartment[] }
  | { ok: false; status: 400 | 500; error: string; message: string };

/** The sub-departments a document's lines name (SOP 1.1): each named one gives its line's department; a line naming
    none keeps the department sent (null here). `saved[i]`: line i's own, kept even after it was retired. */
export async function resolveLinesSub(sb: Db, companyId: number, raws: ReadonlyArray<{ subDepartmentId?: unknown } | undefined>, saved: ReadonlyArray<string | null> = []): Promise<LinesSub> {
  const named = (r: { subDepartmentId?: unknown } | undefined) => r?.subDepartmentId != null && String(r.subDepartmentId).trim() !== '';
  if (!raws.some(named)) return { ok: true, lines: raws.map(() => null), list: [] };
  const loaded = await loadSubDepartments(sb, companyId);
  if (!loaded.ok) return { ok: false, status: 500, error: 'load_failed', message: loaded.error };
  const lines: Array<{ department: Department; subDepartmentId: string } | null> = [];
  for (const [i, r] of raws.entries()) {
    if (!named(r)) { lines.push(null); continue; }
    const s = resolveLineSub(loaded.list, { subDepartmentId: String(r!.subDepartmentId).trim() }, { saved: saved[i] ?? null });
    if (!s.ok) return { ok: false, status: 400, error: s.error, message: `Line ${i + 1}: ${s.message}` };
    lines.push({ department: s.department, subDepartmentId: s.subDepartmentId! });
  }
  return { ok: true, lines, list: loaded.list };
}

/** The side a project counts to: the company's own Rental project is Rental, every other one Renovation. */
export const projectSide = (p: { funding?: string | null; internal_department?: string | null }): 'rental' | 'supply' =>
  (p.funding === 'internal' && p.internal_department === 'rental' ? 'rental' : 'supply');

const KIND_WORDS: Record<RenoKind, string> = { RENOVATION: 'a Dream Crafter', INHOUSE_RENOVATION: 'a The Conts' };

/** Why a project does not fit a line's sub-department (SOP 1.1), or null when it does. Its side must be the line's
    department, a renovation sub-department's brand the project's, and a Company line names none. A line naming no
    sub-department (an older one) is not checked here. */
export function projectMismatch(sub: SubDepartment | null, department: string, p: { name: string; funding?: string | null; internal_department?: string | null }, kind: RenoKind | undefined): string | null {
  if (!sub) return null;
  if (department === 'shared') return 'A Company line names no project.';
  const side = projectSide(p);
  if (department !== side) return `${p.name} is a ${side === 'rental' ? 'Rental' : 'Renovation'} project.`;
  const want = sub.fixedKey ? RENO_KIND_OF[sub.fixedKey] : undefined;
  if (want && side === 'supply' && kind && kind !== want) return `${p.name} is ${KIND_WORDS[kind]} project.`;
  return null;
}

/** The first line of a document whose project does not fit its sub-department, as "Line N: …"; null when all fit. */
export async function checkProjectsFit(sb: Db, companyId: number, list: readonly SubDepartment[],
  lines: ReadonlyArray<{ subDepartmentId?: string | null; department: string; projectId?: number | null }>): Promise<string | null> {
  const ids = [...new Set(lines.filter((l) => l.subDepartmentId && l.projectId != null).map((l) => Number(l.projectId)))];
  if (ids.length === 0) return null;
  const { data } = await sb.schema('public').from('projects').select('id, name, funding, internal_department').eq('company_id', companyId).in('id', ids);
  const byId = new Map(((data ?? []) as Array<{ id: number; name: string; funding: string | null; internal_department: string | null }>).map((p) => [Number(p.id), p]));
  const kinds = await projectRenoKind(sb, companyId, ids);
  for (const [i, l] of lines.entries()) {
    if (!l.subDepartmentId || l.projectId == null) continue;
    const p = byId.get(Number(l.projectId));
    if (!p) continue; // an unknown project is each route's own refusal
    const why = projectMismatch(list.find((s) => s.id === l.subDepartmentId) ?? null, l.department, p, kinds.get(Number(l.projectId)));
    if (why) return `Line ${i + 1}: ${why}`;
  }
  return null;
}
