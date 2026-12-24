import { type Env, one, all } from './db';
import { numericDate } from './format';
import { firstOpenMonth } from '../../src/lib/deductMonth';

export const EXPENSE_CATEGORIES = ['internet', 'electricity', 'water', 'sewerage', 'cleaning', 'housekeeping', 'maintenance', 'utilities', 'consumables', 'furniture', 'management_fee', 'channel_fee', 'other'];
/** Who pays an expense ("Paid by" on screen). Only 'owner' reaches the owner statement; the rest stay in the unit's
 *  own profit and loss. owner = Owner (sharing), the_conts = Company, tenant = Tenant, guest_deposit = Guest. */
export function expenseCategoryLabel(c: string | null | undefined) {
  if (!c) return 'Expense';
  return c === 'sewerage' ? 'Indah Water' : c.replace(/_/g, ' ').replace(/^./, x => x.toUpperCase());
}
export function expenseDayLabel(d: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ''));
  return m ? numericDate(`${m[1]}-${m[2]}-${m[3]}`) : String(d ?? '');
}
export const CHARGE_TO = ['owner', 'the_conts', 'tenant', 'guest_deposit', 'warranty'];

export const UTILITY_KINDS = ['electricity', 'water', 'internet', 'sewerage'];
export const isUtility = (category: string | null | undefined) => UTILITY_KINDS.includes(String(category ?? ''));

/** SQL: true when the expense can no longer change: the owner statement that deducts it (its deduction month: the
 *  month of its date, or a later one for a utility bill that came after its month was final) is finalised, sent or
 *  paid. Alias `e` is the expense and `u` its unit. */
export const LOCKED_SQL = `EXISTS (SELECT 1 FROM owner_statements s WHERE s.owner_id = u.owner_id AND s.state IN ('finalised','sent','paid')
   AND e.deduct_month || '-01' >= s.period_start AND e.deduct_month || '-01' <= s.period_end)`;

export async function finalMonthsFor(env: Env, unitIds: string[], fromMonth: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!unitIds.length) return out;
  const rows = await all<{ unit_id: string; month: string }>(env, `
    SELECT DISTINCT u.id AS unit_id, substr(s.period_start, 1, 7) AS month FROM owner_statements s JOIN units u ON u.owner_id = s.owner_id
    WHERE u.id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND s.state IN ('finalised','sent','paid') AND s.period_end >= ?`,
    JSON.stringify([...new Set(unitIds)]), `${fromMonth}-01`);
  for (const r of rows) { const s = out.get(r.unit_id) ?? new Set<string>(); s.add(r.month); out.set(r.unit_id, s); }
  return out;
}

/** Which statement deducts a cost on this unit dated `date`: its own month, or the next one not final (rolled). The
 *  expenses trigger (migration 0323) still moves it past a month whose category is locked for the unit. */
export async function openDeduction(env: Env, unitId: string, date: string): Promise<{ deductMonth: string; rolled: boolean }> {
  const month = date.slice(0, 7);
  const deductMonth = firstOpenMonth(month, (await finalMonthsFor(env, [unitId], month)).get(unitId) ?? new Set());
  return { deductMonth, rolled: deductMonth !== month };
}

export const utilityDeduction = openDeduction;

export async function isExpenseLocked(env: Env, e: { unit_id: string; deduct_month: string }): Promise<boolean> {
  return isPeriodLocked(env, e.unit_id, `${e.deduct_month}-01`);
}

export async function isPeriodLocked(env: Env, unitId: string, date: string): Promise<boolean> {
  const row = await one(env, `
    SELECT 1 AS x FROM owner_statements s JOIN units u ON u.owner_id = s.owner_id
    WHERE u.id = ? AND s.state IN ('finalised','sent','paid') AND ? >= s.period_start AND ? <= s.period_end LIMIT 1`, unitId, date, date);
  return !!row;
}

export async function lockedUnits(env: Env, unitIds: string[], date: string): Promise<Set<string>> {
  if (!unitIds.length) return new Set();
  const rows = await all<{ unit_id: string }>(env, `
    SELECT DISTINCT u.id AS unit_id FROM owner_statements s JOIN units u ON u.owner_id = s.owner_id
    WHERE u.id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND s.state IN ('finalised','sent','paid') AND ? >= s.period_start AND ? <= s.period_end`,
    JSON.stringify([...new Set(unitIds)]), date, date);
  return new Set(rows.map(r => r.unit_id));
}

const MONTH = /^\d{4}-\d{2}$/;
export const shiftMonth = (ym: string, by: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const nextMonth = (ym: string) => shiftMonth(ym, 1);

export interface ExpenseFilter {
  month: string | null; category: string | null; building: string | null; unit: string | null; owner: string | null; q: string | null;
}

export function readExpenseFilter(url: URL): ExpenseFilter | string {
  const p = (k: string) => url.searchParams.get(k)?.trim() || null;
  const month = p('month') ?? p('period');
  if (month && month !== 'all' && !MONTH.test(month)) return 'Month must look like 2026-08.';
  return { month: month === 'all' ? null : month, category: p('category'), building: p('building'), unit: p('unit') ?? p('unitId'), owner: p('owner'), q: p('q') };
}

export function expenseWhere(f: ExpenseFilter, skip?: keyof ExpenseFilter): { sql: string; args: unknown[] } {
  const parts: string[] = [], args: unknown[] = [];
  if (f.month && skip !== 'month') { parts.push('e.incurred_on >= ? AND e.incurred_on < ?'); args.push(`${f.month}-01`, `${nextMonth(f.month)}-01`); }
  if (f.category && skip !== 'category') { parts.push('e.category = ?'); args.push(f.category); }
  if (f.building && skip !== 'building') { parts.push('u.property_id = ?'); args.push(f.building); }
  if (f.unit && skip !== 'unit') { parts.push('e.unit_id = ?'); args.push(f.unit); }
  if (f.owner && skip !== 'owner') { parts.push('u.owner_id = ?'); args.push(f.owner); }
  if (f.q && skip !== 'q') {
    parts.push(`(e.description ILIKE ? OR e.reference ILIKE ? OR concat_ws(' ', u.unit_number, u.unit_code) ILIKE ? OR p.name ILIKE ?)`);
    const like = `%${f.q.replace(/[%_\\]/g, m => '\\' + m)}%`;
    args.push(like, like, like, like);
  }
  return { sql: parts.length ? 'AND ' + parts.join(' AND ') : '', args };
}

export const EXPENSE_FROM = 'FROM expenses e JOIN units u ON u.id = e.unit_id JOIN properties p ON p.id = u.property_id';
export const expenseOut = (r: any) => ({
  id: r.id, unitId: r.unit_id, unitNumber: r.unit_number, propertyName: r.property_name,
  category: r.category, description: r.description, amount: Number(r.amount),
  incurredOn: r.incurred_on, reference: r.reference, chargeTo: r.charge_to,
  parentExpenseId: r.parent_expense_id ?? null, locked: !!r.locked, receiptDocumentId: r.receipt_document_id ?? null,
  taskId: r.task_id ?? null, maintenanceId: r.maintenance_id ?? null,
  paidAt: r.paid_at ?? null,
});

export const IS_PARENT_SQL = 'EXISTS (SELECT 1 FROM expenses k WHERE k.parent_expense_id = e.id)';
