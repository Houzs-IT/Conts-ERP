// Conts only (not part of Houzs's code): the Property OS units, for a payment voucher's Rental lines (chew 2 Nov 2026;
// SOP 3.2; plan 2026-11-02-voucher-purpose Task 3). Mounted under /accounting, behind the Ledger guard.
//   GET /accounting/units  → { units: [{ id, building, unitNumber, contracts?, team? }] }, sorted by building then number
// `contracts`: of the units whose money is kept by their contract (scm/shared/unit-money.ts); `team`: the renovation team
// that uses a showroom or warehouse, whose costs its are (own-use.ts). So a form can say where a line will be kept before
// it is saved.
// Units are shared masters (public.conts_units, a read-only view over pos.units): no company column.

import { NO_OWN_USE, type OwnUse } from '../acc/rules';
import { activeCompanyId } from '../scm/lib/companyScope';
import type { UnitContract } from '../scm/shared/unit-money';
import { ownUseOf } from './own-use';
import { contractOf } from './unit-money';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;

/** Every contract of the units that have one of these kinds. Unread, a form only says less: the server still decides. */
async function contractsByUnit(sb: any): Promise<Map<string, UnitContract[]>> {
  const { data, error } = await sb.schema('public').from('conts_unit_contracts').select('unit_id, kind, starts_on, ends_on, is_current').limit(5000);
  const of = new Map<string, UnitContract[]>();
  // eslint-disable-next-line no-console
  if (error) console.error("[units] contracts not read:", error.message);
  for (const c of (data ?? []) as Array<Record<string, any>>) of.set(String(c.unit_id), [...(of.get(String(c.unit_id)) ?? []), contractOf(c)]);
  return new Map([...of].filter(([, cs]) => cs.some((c) => c.kind)));
}

export const listUnitsHandler = async (c: Ctx): Promise<Response> => {
  const sb = c.get('supabase');
  const [{ data, error }, contracts] = await Promise.all([sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').limit(5000), contractsByUnit(sb)]);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const { teamOf } = await ownUseOf(sb, activeCompanyId(c) ?? null, (data ?? []).map((u: { id: string }) => u.id)).catch((e: Error): OwnUse => {
    // eslint-disable-next-line no-console
    console.error("[units] teams not read:", e.message);
    return NO_OWN_USE;
  });
  /* The code Property OS shows the unit by (A-12-01), else the number it was imported with (0350). */
  const units = ((data ?? []) as Array<{ id: string; building: string | null; unit_number: string | null; unit_code?: string | null }>)
    .map((u) => ({ id: String(u.id), building: String(u.building ?? ''), unitNumber: String(u.unit_code || u.unit_number || ''), contracts: contracts.get(String(u.id)), team: teamOf.get(String(u.id)) }))
    .sort((a, b) => a.building.localeCompare(b.building) || a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
  return c.json({ units });
};
