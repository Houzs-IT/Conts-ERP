/** The maintenance job list (migration 0459; chew's task flow, 9 Dec 2026): every kind of job a technician can be sent
 *  to do, by category, with what the Maintenance department charges for it (its income) and what the technician is
 *  paid, both dated so a change applies from its date. Shared by the list's routes (functions/api/maintenance/task-types)
 *  and Maintenance > Job list. Amounts in sen. On screen a kind is a job ("Job list"), never a task (docs/VOCABULARY.md). */

export const TASK_CATEGORIES = ['keys', 'check', 'delivery', 'other'] as const;
export type TaskCategory = (typeof TASK_CATEGORIES)[number];
export const TASK_CATEGORY_LABEL: Record<TaskCategory, string> = { keys: 'Keys & access', check: 'Check', delivery: 'Delivery', other: 'Other' };
export const isTaskCategory = (v: unknown): v is TaskCategory => typeof v === 'string' && (TASK_CATEGORIES as readonly string[]).includes(v);

export const TASK_FLAGS = ['asksOutsource', 'needsCheckTarget', 'needsFreeText', 'directOutsource', 'withHelper'] as const;
export type TaskFlag = (typeof TASK_FLAGS)[number];
export const TASK_FLAG_LABEL: Record<TaskFlag, string> = {
  asksOutsource: 'Finished with Done or Need outsource',
  needsCheckTarget: 'Asks what to check',
  needsFreeText: 'Asks for the job in words',
  directOutsource: 'Straight to a contractor',
  withHelper: 'A helper may join',
};
export const TASK_FLAG_SHORT: Record<TaskFlag, string> = {
  asksOutsource: 'Done or Need outsource',
  needsCheckTarget: 'what to check',
  needsFreeText: 'typed in words',
  directOutsource: 'straight to a contractor',
  withHelper: 'helper splits the pay',
};
export const TASK_FLAG_HINT: Record<TaskFlag, string> = {
  asksOutsource: 'The technician finishes it with Done, or Need outsource to hand a repair to the office.',
  needsCheckTarget: 'Adding it asks what to check: plumbing, electrical, aircon and so on.',
  needsFreeText: 'Adding it asks the office to describe the job.',
  directOutsource: 'No technician: it goes straight to the office to arrange a contractor.',
  withHelper: 'A second technician may help, named when it is finished. The pay is split equally.',
};

export const NAME_MAX = 80;
export const FIRST_PRICE_FROM = '2026-11-01';

export interface TaskPrice { effectiveFrom: string; deptCharge: number | null; techPay: number | null }
export type TaskFlags = Record<TaskFlag, boolean>;
export interface TaskTypeInput extends TaskFlags { category: TaskCategory; name: string; sortOrder: number; active: boolean }

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (s: string): boolean => {
  if (!ISO_DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

export function priceOn(prices: readonly TaskPrice[], day: string): TaskPrice | null {
  let best: TaskPrice | null = null;
  for (const p of prices) if (p.effectiveFrom <= day && (!best || p.effectiveFrom > best.effectiveFrom)) best = p;
  return best;
}

export function nextPrice(prices: readonly TaskPrice[], day: string): TaskPrice | null {
  let best: TaskPrice | null = null;
  for (const p of prices) if (p.effectiveFrom > day && (!best || p.effectiveFrom < best.effectiveFrom)) best = p;
  return best;
}

export const defaultPriceFrom = (prices: readonly TaskPrice[], today: string): string => (prices.length ? today : FIRST_PRICE_FROM);

export const flagSummary = (f: Partial<TaskFlags>): string => TASK_FLAGS.filter(k => f[k]).map(k => TASK_FLAG_SHORT[k]).join(' · ');

const money = (v: unknown): number | null | undefined => {
  if (v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100_000_000) return undefined;
  return v;
};

export function checkTaskType(b: unknown, creating: boolean, current?: Partial<TaskFlags>): { value: Partial<TaskTypeInput>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const value: Partial<TaskTypeInput> = {};
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  if (o.category !== undefined || creating) {
    if (isTaskCategory(o.category)) value.category = o.category;
    else errors.category = 'Pick a category.';
  }
  if (o.name !== undefined || creating) {
    const name = typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim() : '';
    if (!name) errors.name = 'Enter the job\'s name.';
    else if (name.length > NAME_MAX) errors.name = `Keep the name to ${NAME_MAX} characters.`;
    else value.name = name;
  }
  for (const k of TASK_FLAGS) {
    if (o[k] === undefined) { if (creating) value[k] = false; continue; }
    if (typeof o[k] !== 'boolean') errors[k] = 'Send true or false.';
    else value[k] = o[k] as boolean;
  }
  if (o.sortOrder !== undefined) {
    if (typeof o.sortOrder === 'number' && Number.isInteger(o.sortOrder) && Math.abs(o.sortOrder) <= 100_000) value.sortOrder = o.sortOrder;
    else errors.sortOrder = 'Enter a whole number.';
  }
  if (o.active !== undefined) {
    if (typeof o.active === 'boolean') value.active = o.active;
    else errors.active = 'Send true or false.';
  }
  const flag = (k: TaskFlag): boolean => value[k] ?? current?.[k] ?? false;
  if (flag('directOutsource')) {
    for (const k of ['asksOutsource', 'withHelper'] as const) {
      if (flag(k)) errors[value[k] ? k : 'directOutsource'] = 'A job sent straight to a contractor has no technician to ask Need outsource or bring a helper.';
    }
  }
  return { value, errors };
}

export const CHECK_TARGETS = ['plumbing', 'electrical', 'aircon', 'furniture', 'appliance', 'other'] as const;
export type CheckTarget = (typeof CHECK_TARGETS)[number];
export const CHECK_TARGET_LABEL: Record<CheckTarget, string> = { plumbing: 'Plumbing', electrical: 'Electrical', aircon: 'Aircon', furniture: 'Furniture', appliance: 'Appliance', other: 'Other' };
const isCheckTarget = (v: unknown): v is CheckTarget => typeof v === 'string' && (CHECK_TARGETS as readonly string[]).includes(v);

export const PASS_KEY_CODE = 'pass_key';
export const TITLE_MAX = 160;

export interface TaskKindForJob extends Pick<TaskFlags, 'needsCheckTarget' | 'needsFreeText' | 'directOutsource'> {
  id: string; code: string | null; name: string; active: boolean;
}

export function checkTaskJob(kind: TaskKindForJob | null, input: { checkTarget?: unknown; title?: unknown }): {
  value: { title: string; category: CheckTarget } | null; errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  if (!kind) return { value: null, errors: { taskTypeId: 'Pick a job from the job list.' } };
  if (!kind.active) return { value: null, errors: { taskTypeId: `${kind.name} is retired from the job list. Pick another job.` } };
  if (kind.code === PASS_KEY_CODE) return { value: null, errors: { taskTypeId: 'A Pass key job has its own form: the key, the day and time.' } };
  let category: CheckTarget = 'other';
  let title = kind.name;
  if (kind.needsCheckTarget) {
    if (isCheckTarget(input.checkTarget)) { category = input.checkTarget; title = `${kind.name}: ${CHECK_TARGET_LABEL[category]}`; }
    else errors.checkTarget = 'Pick what to check.';
  }
  if (kind.needsFreeText) {
    const typed = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim() : '';
    if (!typed) errors.title = 'Say what the job is.';
    else if (typed.length > TITLE_MAX) errors.title = `Keep it to ${TITLE_MAX} characters.`;
    else title = typed;
  }
  if (Object.keys(errors).length) return { value: null, errors };
  return { value: { title: title.slice(0, TITLE_MAX), category }, errors };
}

export function checkTaskPrice(b: unknown): { value: TaskPrice | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  const effectiveFrom = typeof o.effectiveFrom === 'string' ? o.effectiveFrom : '';
  if (!realDay(effectiveFrom)) errors.effectiveFrom = 'Pick the date the price starts.';
  const deptCharge = money(o.deptCharge ?? null);
  const techPay = money(o.techPay ?? null);
  if (deptCharge === undefined) errors.deptCharge = 'Enter RM 0.00 or more.';
  if (techPay === undefined) errors.techPay = 'Enter RM 0.00 or more.';
  if (deptCharge === null && techPay === null) errors.deptCharge = 'Enter the department charge, the technician pay or both.';
  if (Object.keys(errors).length) return { value: null, errors };
  return { value: { effectiveFrom, deptCharge: deptCharge ?? null, techPay: techPay ?? null }, errors };
}
