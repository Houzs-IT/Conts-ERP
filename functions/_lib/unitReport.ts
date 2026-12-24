import { type Env, all, one } from './db';
import { hasColumn } from './auth';
import { unitForMonth, termsFor, loadUnits, classifyCost, costLabel, type Line, type UnitRow, type UnitMonth, type StayMoved } from './ownerStatement';
import { type RevenueModel, isTenancy } from './revenueModel';
import { codeOf } from './unitPurpose';
import { contractTypes, type ContractTypeRow } from './contractTypes';
import { monthEndExclusive } from './revenue';
import { CHANNEL_LABEL } from './hostplatformImport';
import { unitCode } from './ownerReport';
import { ITEM_KEYS, type ItemKey, type ItemMoved, type ReportGroup, type ReportItem, type ReportItems } from '../../src/lib/ownerOverall';

const MODEL_GROUP: Partial<Record<RevenueModel, ReportGroup>> = {
  management: 'PS', management_guarantee: 'PS', management_yearly_guarantee: 'PS', long_term: 'LT', master_lease: 'RTR',
};

const TRADED = new Set(['master_lease', 'long_term']);
export const isTraded = (model: string | null | undefined): boolean => TRADED.has(model ?? '');
export const asTrading = (u: UnitRow): UnitRow => ({
  ...u,
  revenue_model: isTraded(u.revenue_model) ? 'grr' : u.revenue_model,
  history: u.history?.map(h => (isTraded(h.revenue_model) ? { ...h, revenue_model: 'grr' } : h)),
});

export function groupOf(types: readonly ContractTypeRow[], u: UnitRow, m: Pick<UnitMonth, 'terms'>, month: string): { group: ReportGroup; code: string | null } {
  if (m.terms.source !== 'contract') return { group: 'NONE', code: null };
  const stored = unitForMonth(u, month).contract_id === u.contract_id ? u.contract_code : null;
  const code = codeOf(types, m.terms.model as RevenueModel, stored);
  const group = types.find(type => type.code === code)?.hasFixedOwnerAmount ? 'MANAGE' : MODEL_GROUP[m.terms.model as RevenueModel];
  return { group: group ?? 'NONE', code: code || null };
}

/** As groupOf, except that a unit kept for the company's own use (a showroom or a warehouse, `ownUse`) is OWN: listed
 *  on its own, with its contract's code, so its owner's rent is on the report (chew, 1 Dec 2026: "想要，但分类，就是我
 *  自己的purpose的unit"; the owner workbook pays these rents with the others). With no contract for the month it stays
 *  NONE, like any unit, so nothing is paid on a guess. */
export function reportGroupOf(types: readonly ContractTypeRow[], u: UnitRow, m: Pick<UnitMonth, 'terms'>, month: string, ownUse: ReadonlySet<string>): { group: ReportGroup; code: string | null } {
  const kind = groupOf(types, u, m, month);
  return ownUse.has(u.id) && kind.group !== 'NONE' ? { group: 'OWN', code: kind.code } : kind;
}

export async function unitGroups(env: Env, months: readonly string[]): Promise<Record<string, Record<string, ReportGroup>>> {
  const [units, types, nonRental] = await Promise.all([loadUnits((sql, ...args) => all(env, sql, ...args)), contractTypes(env), nonRentalUnits(env)]);
  return Object.fromEntries(months.map(month => [month, Object.fromEntries(units.map(u =>
    [u.id, reportGroupOf(types, u, { terms: termsFor(unitForMonth(u, month), 0) }, month, nonRental).group]))]));
}

export async function secondListings(env: Env, units: readonly { id: string; owner_id: string }[]): Promise<Map<string, string>> {
  const ownerOf = new Map(units.map(u => [u.id, u.owner_id]));
  const rows = await all<{ id: string; parent_unit_id: string }>(env, 'SELECT id, parent_unit_id FROM units WHERE parent_unit_id IS NOT NULL');
  return new Map(rows.filter(r => ownerOf.has(r.id) && ownerOf.get(r.id) === ownerOf.get(r.parent_unit_id)).map(r => [r.id, r.parent_unit_id]));
}

export async function nonRentalUnits(env: Env): Promise<Set<string>> {
  if (!(await hasColumn(env, 'units', 'purpose'))) return new Set();
  const rows = await all<{ id: string }>(env, `SELECT id FROM units WHERE purpose IS NOT NULL AND purpose <> 'rental'`);
  return new Set(rows.map(r => r.id));
}

const DAY = 864e5;
const days = (from: string, toEx: string) => Math.max(0, Math.round((Date.parse(`${toEx}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY));
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY).toISOString().slice(0, 10);

export async function rentOutIncome(env: Env, months: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!months.length || !(await hasColumn(env, 'owner_contracts', 'rent_out_amount'))) return out;
  const rows = await all<{ unit_id: string; rent_out_amount: number; starts_on: string | null; ends_on: string | null }>(env,
    `SELECT unit_id, rent_out_amount, starts_on::text AS starts_on, ends_on::text AS ends_on FROM owner_contracts
     WHERE revenue_model = 'master_lease' AND rent_out_amount > 0 AND unit_id IS NOT NULL`);
  for (const month of months) {
    const start = `${month}-01`, endEx = monthEndExclusive(month), inMonth = days(start, endEx);
    for (const r of rows) {
      const from = r.starts_on && r.starts_on > start ? r.starts_on.slice(0, 10) : start;
      const toEx = r.ends_on && nextDay(r.ends_on.slice(0, 10)) < endEx ? nextDay(r.ends_on.slice(0, 10)) : endEx;
      const covered = days(from, toEx);
      if (!covered) continue;
      const key = `${r.unit_id}|${month}`;
      out.set(key, (out.get(key) ?? 0) + Math.round((Number(r.rent_out_amount) * covered) / inMonth));
    }
  }
  return out;
}

export interface RentReceived { on: string; doc: string; amount: number }

/** A long-term unit's rent from its tenants as the books have it (chew, 22 Dec 2026, of a long-term unit let to tenants:
 *  "A 实际收到的钱", the money actually received, not an amount in its contract): what is booked on Long Term Income
 *  (550-0060) for the unit, each document by the day it is booked (migration 0525, pos.ledger_unit_rent). Rent paid
 *  ahead counts in the month it was received, as the books count it. Key: `unitId|yyyy-mm`. None before 0525 is applied. */
export async function ledgerUnitRent(env: Env, months: readonly string[]): Promise<Map<string, RentReceived[]>> {
  const out = new Map<string, RentReceived[]>();
  if (!months.length) return out;
  if ((await one<{ ok: boolean }>(env, `SELECT to_regprocedure('pos.ledger_unit_rent(date,date)') IS NOT NULL AS ok`))?.ok !== true) return out;
  const asked = new Set(months);
  const sorted = [...asked].sort();
  const rows = await all<{ unit_id: string; entry_date: string; doc_no: string; amount_sen: number | string }>(env,
    `SELECT unit_id, entry_date::text AS entry_date, doc_no, amount_sen FROM pos.ledger_unit_rent(?::date, ?::date) ORDER BY entry_date, doc_no`,
    `${sorted[0]}-01`, monthEndExclusive(sorted[sorted.length - 1]!));
  for (const r of rows) {
    const month = r.entry_date.slice(0, 7);
    if (!asked.has(month)) continue;
    const key = `${r.unit_id}|${month}`;
    out.set(key, [...(out.get(key) ?? []), { on: r.entry_date.slice(0, 10), doc: r.doc_no, amount: Number(r.amount_sen) }]);
  }
  return out;
}

export interface TenantRent { amount: number; received: readonly RentReceived[] | null }
export async function tenantRent(env: Env, months: readonly string[]): Promise<(unitId: string, model: string | null | undefined, month: string) => TenantRent> {
  const [contract, books] = await Promise.all([rentOutIncome(env, months), ledgerUnitRent(env, months)]);
  return (unitId, model, month) => {
    const key = `${unitId}|${month}`;
    if (model === 'master_lease') return { amount: contract.get(key) ?? 0, received: null };
    if (!isTenancy(model as RevenueModel)) return { amount: 0, received: null };
    const received = books.get(key) ?? [];
    return { amount: received.reduce((n, r) => n + r.amount, 0), received };
  };
}

const nightsBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

export function itemMoved(unitId: string, m: StayMoved): ItemMoved {
  const side = m.fromUnitId === unitId ? 'from' : 'to';
  return {
    side, otherCode: side === 'from' ? unitCode(m.toProperty, m.toNumber) : unitCode(m.fromProperty, m.fromNumber), movedOn: m.movedOn,
    nights: m.nights, amount: m.amount, stayNights: m.stay.nights, stayAmount: m.stay.amount,
  };
}

export const isRentLine = (l: Line): boolean => l.type === 'gross' && (l.category === 'long_term_rent' || l.category === 'rent_fee');
export function rentLineText(l: Pick<Line, 'description'>): string {
  const text = l.description.split(' · ').slice(1).join(' · ') || 'Monthly rent';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function reportItems(f: UnitMonth, m: UnitMonth, rentIn: number, miscMonthly: number, received?: readonly RentReceived[] | null): ReportItems {
  const items = Object.fromEntries(ITEM_KEYS.map(k => [k, [] as ReportItem[]])) as ReportItems;
  const rent = f.lines.find(isRentLine);
  if (rent) items.income.push({ on: rent.occurredOn, label: rentLineText(rent), amount: rent.amount });
  for (const s of f.stayIncome) {
    const all = nightsBetween(s.checkIn, s.checkOut), cut = s.nights !== all;
    const nights = cut ? `${s.nights} of ${all} nights` : `${s.nights} ${s.nights === 1 ? 'night' : 'nights'}`;
    items.income.push({ on: s.checkIn, to: s.checkOut, label: s.guestName || 'Guest',
      note: `${nights} · ${(CHANNEL_LABEL as Record<string, string>)[s.channel] ?? s.channel}`, amount: s.amount,
      ...(cut && s.pieces.length ? { pieces: s.pieces } : {}), stayId: s.id, ...(s.moved ? { moved: itemMoved(f.unitId, s.moved) } : {}) });
  }
  if (received?.length) for (const r of received) items.income.push({ on: r.on, label: 'Rent received', note: r.doc, amount: r.amount });
  else if (rentIn) items.income.push({ on: `${f.month}-01`, label: 'Rent from the tenant', note: 'rent to rent', amount: rentIn });
  const costs = Object.values(f.stageCosts).flat().sort((a, b) => a.incurred_on.localeCompare(b.incurred_on));
  for (const c of costs) {
    const category = classifyCost(c);
    const key = (category.startsWith('cleaning') ? 'cleaning' : category) as ItemKey;
    items[key].push({ on: c.incurred_on.slice(0, 10), label: costLabel(c), ...(c.reference ? { note: c.reference } : {}), amount: Number(c.amount) });
  }
  if (f.miscCharge.amount) {
    items.misc.push({ label: `RM ${(miscMonthly / 100).toFixed(2)} × ${(f.miscCharge.occupancy * 100).toFixed(2)}% occupancy`, amount: f.miscCharge.amount });
  }
  for (const l of m.lines) {
    if (l.type !== 'adjustment' || (l.category !== 'owner_credit' && l.category !== 'owner_charge')) continue;
    items.o2.push({ on: l.occurredOn.slice(0, 10), label: l.description, ...(l.reference ? { note: l.reference } : {}), amount: l.amount });
  }
  return items;
}
