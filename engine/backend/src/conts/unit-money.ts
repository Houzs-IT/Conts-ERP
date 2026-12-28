// ----------------------------------------------------------------------------
// Conts only: a document's lines for units, put on the accounts their contracts give. The rule is scm/shared/unit-money.ts;
// the contracts are Property OS's (public.conts_unit_contracts, migration 0552). Money received (scm/routes/receipts.ts) and
// what is paid out (scm/routes/payment-vouchers.ts, combined-voucher.ts, scm/routes/ap-invoices.ts) pass their lines
// through here before they are checked and saved, so a form, the AI connector and a payment request keep a unit's money
// alike. Each throws when the contracts cannot be read, before anything is saved.
// ----------------------------------------------------------------------------
import { chunkIn } from '../scm/lib/paginate-all';
import { movesIn, movesOut, moneyIn, moneyOut, OWNER_CLEANING, type UnitContract } from '../scm/shared/unit-money';
import { cleaningTeam, loadSubDepartments } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */

/** Every contract of these units, by unit. */
export async function contractsOf(sb: any, unitIds: Iterable<string>): Promise<Map<string, UnitContract[]>> {
  const r = await chunkIn<Record<string, any>>([...new Set(unitIds)], (part, f, t) => sb.schema('public').from('conts_unit_contracts')
    .select('id, unit_id, kind, starts_on, ends_on, is_current').in('unit_id', part).order('id').range(f, t));
  if (r.error) throw new Error(`units' contracts: ${r.error.message}`);
  const of = new Map<string, UnitContract[]>();
  for (const c of r.data) of.set(String(c.unit_id), [...(of.get(String(c.unit_id)) ?? []), contractOf(c)]);
  return of;
}
/** A row of public.conts_unit_contracts, as the rule reads it. */
export const contractOf = (c: Record<string, any>): UnitContract => ({ kind: c.kind ?? null, startsOn: c.starts_on ?? null, endsOn: c.ends_on ?? null, current: c.is_current === true });

type Received = { code: string; description: string | null; unitId: string | null; subDepartmentId?: string | null };
/** Money received on `day`, each line on its account. What an owner pays for cleaning is the Cleaning team's. `months`:
 *  the months a rent that waits is income in (receipt-rents.ts). */
export async function keepReceived<L extends Received>(sb: any, companyId: number, day: string, lines: readonly L[]): Promise<Array<L & { months: string[] }>> {
  const contracts = await contractsOf(sb, lines.flatMap((l) => (l.unitId && movesIn(l.code) ? [l.unitId] : [])));
  const kept = lines.map((l) => {
    if (!l.unitId) return { ...l, months: [] };
    const to = moneyIn({ account: l.code, words: l.description, day, contracts: contracts.get(l.unitId) ?? [] });
    return { ...l, code: to.account, months: to.months };
  });
  if (!kept.some((l) => l.unitId && l.code === OWNER_CLEANING)) return kept;
  const teams = await loadSubDepartments(sb, companyId);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  const team = cleaningTeam(teams.list)?.id;
  return team ? kept.map((l) => (l.unitId && l.code === OWNER_CLEANING ? { ...l, subDepartmentId: team } : l)) : kept;
}

/** The account each line of money paid out on `day` is taken from, in their order. */
export async function paidFrom(sb: any, day: string, lines: ReadonlyArray<{ account: string; words?: string | null; unitId?: string | null }>): Promise<string[]> {
  const contracts = await contractsOf(sb, lines.flatMap((l) => (l.unitId && movesOut(l.account) ? [l.unitId] : [])));
  return lines.map((l) => (l.unitId ? moneyOut({ ...l, day, contracts: contracts.get(l.unitId) ?? [] }) : l.account));
}

type VoucherRow = { debit_account_code: string; description?: string | null; unit_id?: string | null };
/** A voucher's rows, each put on its account. `unitOf`: the unit of a row that does not say it (an edit keeps the one it had). */
export async function keepPaid<R extends VoucherRow>(sb: any, day: string, rows: readonly R[], unitOf: (r: R) => string | null | undefined = (r) => r.unit_id): Promise<void> {
  const from = await paidFrom(sb, day, rows.map((r) => ({ account: r.debit_account_code, words: r.description, unitId: unitOf(r) })));
  rows.forEach((r, i) => { r.debit_account_code = from[i]!; });
}
