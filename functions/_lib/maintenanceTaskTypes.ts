import { type Env, all } from './db';
import { hasColumn } from './auth';
import { can } from './access';
import { priceOn, nextPrice, type TaskCategory, type TaskPrice } from '../../src/lib/maintenanceTaskTypes';

/** The maintenance job list (migration 0459): every kind of job a technician can be sent to do, with the Maintenance
 *  department's charge and the technician's pay, dated (src/lib/maintenanceTaskTypes.ts). Read only once the
 *  migration is applied. */
export const hasTaskTypes = (env: Env) => hasColumn(env, 'maintenance_task_prices', 'tech_pay');

/** Changing the list and its prices is a power given one by one (Users and roles: "Maintenance job list"); management
 *  always has it. The rest of the office reads the list through Maintenance. */
export const JOB_LIST_AREA = 'maintenanceJobList';
export const mayEditJobList = (session: Parameters<typeof can>[0]) => can(session, JOB_LIST_AREA, 'edit');

interface TypeRow {
  id: string; code: string | null; category: TaskCategory; name: string; asks_outsource: number; needs_check_target: number;
  needs_free_text: number; direct_outsource: number; with_helper: number; sort_order: number; active: number; updated_at: string;
}
interface PriceRow { type_id: string; effective_from: string; dept_charge: number | null; tech_pay: number | null }

const num = (v: unknown): number | null => (v == null ? null : Number(v));

export function taskTypeView(r: TypeRow, prices: TaskPrice[], today: string) {
  return {
    id: r.id, code: r.code, category: r.category, name: r.name,
    asksOutsource: !!Number(r.asks_outsource), needsCheckTarget: !!Number(r.needs_check_target), needsFreeText: !!Number(r.needs_free_text),
    directOutsource: !!Number(r.direct_outsource), withHelper: !!Number(r.with_helper), sortOrder: Number(r.sort_order), active: !!Number(r.active),
    updatedAt: r.updated_at,
    /** In force today, the next change after today, and every dated price, newest first. */
    price: priceOn(prices, today), next: nextPrice(prices, today), prices,
  };
}
export type TaskTypeView = ReturnType<typeof taskTypeView>;

/** Every kind (or one), with its prices: two reads, whatever the list's length. */
export async function loadTaskTypes(env: Env, today: string, id?: string): Promise<TaskTypeView[]> {
  const where = id ? 'WHERE id = ?' : '';
  const types = await all<TypeRow>(env, `SELECT id, code, category, name, asks_outsource, needs_check_target, needs_free_text, direct_outsource,
      with_helper, sort_order, active, updated_at
    FROM maintenance_task_types ${where}
    ORDER BY CASE category WHEN 'keys' THEN 1 WHEN 'check' THEN 2 WHEN 'delivery' THEN 3 ELSE 4 END, active DESC, sort_order, lower(name)`, ...(id ? [id] : []));
  if (!types.length) return [];
  const prices = await all<PriceRow>(env, `SELECT type_id, effective_from, dept_charge, tech_pay FROM maintenance_task_prices
    ${id ? 'WHERE type_id = ?' : ''} ORDER BY effective_from DESC`, ...(id ? [id] : []));
  const byType = new Map<string, TaskPrice[]>();
  for (const p of prices) {
    const list = byType.get(p.type_id) ?? [];
    list.push({ effectiveFrom: p.effective_from, deptCharge: num(p.dept_charge), techPay: num(p.tech_pay) });
    byType.set(p.type_id, list);
  }
  return types.map(t => taskTypeView(t, byType.get(t.id) ?? [], today));
}

/** A row's columns from the checked fields (src/lib/maintenanceTaskTypes.ts checkTaskType). */
export const COLUMN_OF = {
  category: 'category', name: 'name', asksOutsource: 'asks_outsource', needsCheckTarget: 'needs_check_target', needsFreeText: 'needs_free_text',
  directOutsource: 'direct_outsource', withHelper: 'with_helper', sortOrder: 'sort_order', active: 'active',
} as const;
export const toColumn = (v: unknown): unknown => (typeof v === 'boolean' ? (v ? 1 : 0) : v);

/** A clash with another active kind of the same name in the category (the unique index of 0459). */
export const isNameClash = (e: unknown) => /maintenance_task_types_name_key/.test(e instanceof Error ? e.message : String(e));
