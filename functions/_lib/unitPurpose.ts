import { type Env, one, all, run, nowIso } from './db';
import { hasColumn } from './auth';
import type { RevenueModel } from './revenueModel';
import type { ContractTypeRow } from './contractTypes';

export const PURPOSES = ['rental', 'showroom', 'warehouse'] as const;
export type Purpose = typeof PURPOSES[number];
export const PURPOSE_LABEL: Record<Purpose, string> = { rental: 'Rental', showroom: 'Showroom', warehouse: 'Warehouse' };
export const USED_BY = ['the_conts', 'dream_crafter', 'inhouse_reno'] as const;
export type UsedBy = typeof USED_BY[number];

export type BedSize = string;
export interface Bed { size: BedSize; quantity: number }

export const purposeReady = (env: Env) => hasColumn(env, 'units', 'purpose');

export async function rentalOnly(env: Env, alias = 'u'): Promise<string> {
  return (await purposeReady(env)) ? ` AND ${alias}.purpose = 'rental'` : '';
}
export async function purposeOf(env: Env, unitId: string): Promise<Purpose | null> {
  if (!(await purposeReady(env))) return (await one(env, 'SELECT 1 AS x FROM units WHERE id = ?', unitId)) ? 'rental' : null;
  const r = await one<{ purpose: string }>(env, 'SELECT purpose FROM units WHERE id = ?', unitId);
  return r ? (r.purpose as Purpose) : null;
}
export const NOT_ON_CHANNELS = 'Showroom and warehouse units are not connected to the channels.';

export function invalidBeds(v: unknown): string | null {
  if (!Array.isArray(v)) return 'Beds must be a list.';
  if (v.length > 30) return 'At most 30 bed sizes on a unit.';
  const seen = new Set<string>();
  for (const b of v) {
    if (!b || typeof b !== 'object' || typeof (b as Bed).size !== 'string' || !(b as Bed).size) return 'Pick a bed size.';
    if (seen.has((b as Bed).size)) return 'Each bed size once; change its quantity instead.';
    seen.add((b as Bed).size);
    const q = (b as Bed).quantity;
    if (!Number.isInteger(q) || q < 1 || q > 20) return 'Enter 1 to 20 beds.';
  }
  return null;
}

export interface BayInput { lotNumber: string; level?: string | null; note?: string | null }
export function invalidBays(v: unknown): string | null {
  if (!Array.isArray(v)) return 'Car park bays must be a list.';
  if (v.length > 30) return 'At most 30 bays on a unit.';
  for (const b of v) {
    if (!b || typeof b !== 'object' || typeof (b as BayInput).lotNumber !== 'string' || !(b as BayInput).lotNumber.trim()) return 'Every bay needs its lot number.';
    if ((b as BayInput).lotNumber.trim().length > 40) return 'A lot number is at most 40 characters.';
    const lv = (b as BayInput).level, nt = (b as BayInput).note;
    if (lv != null && (typeof lv !== 'string' || lv.length > 40)) return 'The level is at most 40 characters.';
    if (nt != null && (typeof nt !== 'string' || nt.length > 200)) return 'The note is at most 200 characters.';
  }
  return null;
}

export type ContractCode = string;

export function codeOf(types: readonly ContractTypeRow[], revenueModel: RevenueModel, stored?: string | null): ContractCode {
  if (stored && types.some(t => t.code === stored)) return stored;
  return (types.find(t => t.revenueModel === revenueModel && t.isDefaultForModel) ?? types.find(t => t.revenueModel === revenueModel))?.code ?? stored ?? '';
}

export const offeredTypes = (types: readonly ContractTypeRow[], currentCode?: string | null): ContractTypeRow[] =>
  types.filter(t => t.isActive || t.code === currentCode);

export interface UnitExtras { purpose: Purpose; usedBy: UsedBy | null; beds: Bed[]; parkingBays: { id: string; lotNumber: string; level: string | null; note: string | null }[] }

export async function extrasFor(env: Env, ids: string[] | null): Promise<Map<string, UnitExtras>> {
  const out = new Map<string, UnitExtras>();
  if (!(await purposeReady(env))) return out;
  const filter = ids ? ' WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))' : '';
  const args = ids ? [JSON.stringify(ids)] : [];
  const [units, bays] = await Promise.all([
    all<{ id: string; purpose: Purpose; used_by: UsedBy | null; beds: unknown }>(env, `SELECT id, purpose, used_by, beds FROM units${ids ? ' WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))' : ''}`, ...args),
    all<{ id: string; unit_id: string; lot_number: string; level: string | null; note: string | null }>(env, `SELECT id, unit_id, lot_number, level, note FROM unit_parking_bays${filter} ORDER BY unit_id, sort_order, lot_number`, ...args),
  ]);
  for (const u of units) {
    const beds = typeof u.beds === 'string' ? JSON.parse(u.beds) : u.beds;
    out.set(u.id, { purpose: u.purpose, usedBy: u.used_by, beds: Array.isArray(beds) ? beds : [], parkingBays: [] });
  }
  for (const b of bays) out.get(b.unit_id)?.parkingBays.push({ id: b.id, lotNumber: b.lot_number, level: b.level, note: b.note });
  return out;
}

export function bedsLabel(beds: Bed[], sizes: readonly { key: string; label: string }[]): string {
  return beds.map(b => `${b.quantity} ${sizes.find(s => s.key === b.size)?.label ?? b.size}`).join(' · ');
}
export function bayLabel(b: { lotNumber: string; level?: string | null; note?: string | null }): string {
  const lot = b.lotNumber.trim(), level = b.level?.trim().replace(/^(level|lvl|l)\s*(?=\d)/i, ''), note = b.note?.trim();
  return `${level ? `LEVEL ${level}-LOT-${lot}` : lot}${note ? ` (${note})` : ''}`;
}
export function baysLabel(bays: { lotNumber: string; level?: string | null; note?: string | null }[]): string {
  if (!bays.length) return '';
  return `${bays.length} ${bays.length === 1 ? 'bay' : 'bays'}: ${bays.map(bayLabel).join(', ')}`;
}

export async function saveBays(env: Env, unitId: string, bays: BayInput[]) {
  await run(env, 'DELETE FROM unit_parking_bays WHERE unit_id = ?', unitId);
  if (!bays.length) return;
  const now = nowIso();
  await run(env, `INSERT INTO unit_parking_bays (id, unit_id, lot_number, level, note, sort_order, created_at)
    SELECT gen_random_uuid()::text, ?, x.lot, NULLIF(x.level, ''), NULLIF(x.note, ''), x.n, ? FROM jsonb_to_recordset(?::text::jsonb) AS x(lot text, level text, note text, n int)`,
    unitId, now, JSON.stringify(bays.map((b, n) => ({ lot: b.lotNumber.trim(), level: b.level?.trim() ?? '', note: b.note?.trim() ?? '', n }))));
}

export async function parkingFor(env: Env, unitId: string): Promise<string | null> {
  if (!(await purposeReady(env))) return null;
  const bays = await all<{ lot_number: string; level: string | null; note: string | null }>(env, 'SELECT lot_number, level, note FROM unit_parking_bays WHERE unit_id = ? ORDER BY sort_order, lot_number', unitId);
  return baysLabel(bays.map(b => ({ lotNumber: b.lot_number, level: b.level, note: b.note }))) || null;
}
