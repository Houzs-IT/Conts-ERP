// ----------------------------------------------------------------------------
// What owners' credits and charges (O2) do to the costs on the Profit and loss · Rental page (chew, 22 Dec 2026: "o2 拿回的
// 应该和我的付款抵消"). A charge comes off the account of the payment it takes back, and a credit for a cost the owner paid for
// us goes onto it: owner-o2.ts says which, by the payment, or by its words.
//
// What is `left` is on no line of the page: one that names nothing, and one for another department's or team's payment.
// One on a balance sheet account was never a cost, so taking it back changes no profit: it is in neither.
//
// A Make final writes the same to the ledger (owner-bills.ts, owner-invoices.ts, month-entries.ts), and the page starts
// from the ledger: o2Booked says what those entries have done there already, so the page takes nothing off twice.
// ----------------------------------------------------------------------------
import { countsInTheBooks } from '../acc/reversal-pairs';
import { usersTags } from '../acc/rules';
import { paginateAll } from '../scm/lib/paginate-all';
import { MANAGED_SOURCE } from './month-entries';
import { ownUseOf } from './own-use';
import { OWNER_BILL_SOURCE } from './owner-bills';
import { OWNER_O2_SOURCE } from './owner-invoices';
import { otherTeamsOf, sortO2, type O2Item } from './owner-o2';
import { loadSubDepartments } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
/** An owner credit or charge as Property OS sends it (src/lib/rentalSplit.ts), a charge below zero, in sen. */
export type OwnerItem = { id: string; unitId: string; amount: number; text?: string };
/** What owners paid back of the costs on one account; below zero, what they paid for us. */
export type PaidBack = { code: string; name: string; amountSen: number };
export type O2PaidBack = { paidBack: PaidBack[]; left: { chargesSen: number; creditsSen: number } };

const BALANCE_SHEET = new Set(['ASSET', 'LIABILITY', 'EQUITY']);

export async function o2PaidBack(sb: any, companyId: number, items: readonly OwnerItem[]): Promise<O2PaidBack> {
  const left = { chargesSen: 0, creditsSen: 0 };
  const { parts, chart, otherTeams } = await sortO2(sb, companyId, items satisfies readonly O2Item[]);
  const own = await ownUseOf(sb, companyId, items.flatMap((x, i) => (parts[i]!.length > 0 ? [x.unitId] : [])));
  const back = new Map<string, number>();
  items.forEach((x, i) => {
    let rest = x.amount;
    for (const p of parts[i]!) {
      const type = chart.get(p.code)?.type ?? '';
      const rental = p.department === 'rental' && !(p.subId && otherTeams.has(p.subId)) && !usersTags({ department: p.department, unitId: x.unitId, subDepartmentId: p.subId }, own);
      if (rental && BALANCE_SHEET.has(type)) rest -= p.amount;
      else if (rental && type === 'EXPENSE') { rest -= p.amount; back.set(p.code, (back.get(p.code) ?? 0) - p.amount); }
    }
    if (rest < 0) left.chargesSen -= rest; else left.creditsSen += rest;
  });
  return {
    paidBack: [...back].filter(([, sen]) => sen !== 0).sort(([a], [b]) => a.localeCompare(b)).map(([code, amountSen]) => ({ code, name: chart.get(code)?.name ?? code, amountSen })),
    left,
  };
}

/** What those entries come to on Rental's costs in the ledger's days `from` to `to`, signed as `paidBack`. */
export async function o2Booked(sb: any, companyId: number, from: string, to: string): Promise<PaidBack[]> {
  const [teams, read] = await Promise.all([
    loadSubDepartments(sb, companyId),
    paginateAll<Record<string, any>>((f, t) => sb.from('v_gl_entries')
      .select('line_id, account_code, account_name, account_type, debit_sen, credit_sen, sub_department_id, posted, reversed, reversed_by_je')
      .eq('company_id', companyId).in('source_type', [OWNER_BILL_SOURCE, OWNER_O2_SOURCE, MANAGED_SOURCE]).eq('department', 'rental')
      .gte('entry_date', from).lte('entry_date', to).order('line_id').range(f, t)),
  ]);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  if (read.error) throw new Error(`owners' entries: ${read.error.message}`);
  const others = otherTeamsOf(teams.list), of = new Map<string, PaidBack>();
  for (const l of read.data ?? []) {
    if (l.account_type !== 'EXPENSE' || !countsInTheBooks(l) || others.has(l.sub_department_id)) continue;
    of.set(l.account_code, { code: l.account_code, name: l.account_name ?? l.account_code, amountSen: (of.get(l.account_code)?.amountSen ?? 0) + Number(l.credit_sen) - Number(l.debit_sen) });
  }
  return [...of.values()].filter((x) => x.amountSen !== 0).sort((a, b) => a.code.localeCompare(b.code));
}
