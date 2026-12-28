// ----------------------------------------------------------------------------
// Conts only: what a showroom or a warehouse costs is the cost of the team that uses it (chew agreed, 22 Dec 2026). Its
// Purpose and Used by in Property OS say which (public.conts_own_use_units, migration 0557): Inhouse Reno is In-house Reno
// (The Conts), Dream Crafter is Renovation (Dream Crafter). Used by The Conts, or by nobody named, it stays Rental's.
//
// A document keeps Rental and the unit, as it is typed. In the ledger its line goes to the team, on the same account and
// with the unit still on it, and the bank or the creditor beside it is split by the same departments (acc/rules.ts
// usersTags, bookedTags). Whatever books a line for a unit asks here:
//   vouchers, bills, money received, petty cash     scm/routes/payment-vouchers.ts, ap-invoices.ts, receipts.ts; petty-cash-ledger.ts
//   the entries the system makes for a unit         utility-accrual.ts, owner-bills.ts, owner-invoices.ts
// and so do the reports that read a document instead of its entry (money-in-out.ts, o2-paid-back.ts). A manual journal is
// booked as it is typed.
//
// A unit that changes hands moves nothing already booked. Each read throws when it fails, before anything is booked: a cost
// is never put on the wrong team because its unit could not be read.
// ----------------------------------------------------------------------------
import { accMastersCompanyId } from '../acc/masters-company';
import { NO_OWN_USE, usersTags, type OwnUse, type RuleLine } from '../acc/rules';
import { paginateAll } from '../scm/lib/paginate-all';
import { loadSubDepartments, type FixedKey } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
/** The team behind each Used by a cost follows (functions/_lib/unitPurpose.ts USED_BY). */
const TEAM_OF: Partial<Record<string, FixedKey>> = { inhouse_reno: 'theconts', dream_crafter: 'dreamcrafter' };

/** Which of these units a renovation team uses. Reads nothing when no unit is named. */
export async function ownUseOf(sb: any, companyId: number | null, unitIds: Iterable<string | null | undefined>): Promise<OwnUse> {
  const named = new Set([...unitIds].filter(Boolean));
  if (named.size === 0) return NO_OWN_USE;
  const r = await paginateAll<{ id: string; used_by: string | null }>((f, t) => sb.schema('public').from('conts_own_use_units').select('id, used_by').order('id').range(f, t));
  if (r.error) throw new Error(`who uses these units: ${r.error.message}`);
  const used = (r.data ?? []).flatMap((u) => { const key = TEAM_OF[u.used_by ?? '']; return key && named.has(u.id) ? [{ id: u.id, key }] : []; });
  if (used.length === 0) return NO_OWN_USE;
  const teams = await loadSubDepartments(sb, accMastersCompanyId(companyId, 'ownUseOf'));
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  const idOf = (key: FixedKey): string => {
    const team = teams.list.find((s) => s.fixedKey === key);
    if (!team) throw new Error(`No built-in department for ${key}.`);
    return team.id;
  };
  return { teamOf: new Map(used.map((u) => [u.id, idOf(u.key)])), rentalGeneral: idOf('rental_general') };
}

/** Entries whose lines name their units, each line on the team that uses its unit. */
export async function onUsersTeams<E extends { lines: RuleLine[] }>(sb: any, companyId: number, entries: readonly E[]): Promise<E[]> {
  const own = await ownUseOf(sb, companyId, entries.flatMap((e) => e.lines.map((l) => l.unitId)));
  return entries.map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l, ...usersTags(l, own) })) }));
}
