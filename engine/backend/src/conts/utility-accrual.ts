// Conts only (not part of Houzs's code): a utility bill's cost, booked against its accrual as soon as the bill goes to
// finance, in the month the bill is for (chew: "水电费的月份就跟回正确的月份，付款就跟回付款的月份"; go-ahead 22 Dec 2026; until then it
// was booked once the bill was paid, 16 Nov 2026). A utility request's lines start on their kind's accrual
// (utility-bill-routes.ts UTILITY_ACCRUAL). While the request stands (sent, part paid, paid, or closed short) it holds,
// per day its bills are booked on,
//   Dr the kind's expense (650-00xx) / Cr its accrual (420-00xx)
// and its payment voucher books Dr accrual / Cr bank, so the accrual nets to nil once it is paid and the payment sits in
// the month it is paid. The day: the bill's own date when it falls in the month the bill is for (the month its line
// names, "Electricity 2026-11 …"), else that month's last day, so a period that runs into the next month (wifi's)
// stays in the bill's month; only the ledger start moves it. Rejected or withdrawn (finance turned it back, or the
// owner paid it): the cost goes, reversed on its own day so its month nets to nothing. Bills changed, or the request
// sent again: what no longer matches is reversed the same way and booked again. A line finance put on another account
// (expensed it directly) is left alone, as is a kind whose expense account the chart does not have yet. Best effort:
// a failure is logged, never undoes what moved the request. Migration 0522 brought the requests sent before this in.
import { postJournal, reverseJournal } from '../acc/engine';
import { loadLedgerSettings } from '../acc/ledger-settings';
import type { RuleLine } from '../acc/rules';
import { onUsersTeams } from './own-use';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

/** Each accrual's expense: 420-0010 electrical, 420-0020 water, 420-0030 internet, 420-0040 Indah Water. Indah Water's
 *  expense is 650-0130, not 650-0040, which is ABNB CLEANING EXPENSE in the chart (chew, 17 Nov 2026). */
export const ACCRUAL_EXPENSE: Record<string, string> = { '420-0010': '650-0020', '420-0020': '650-0010', '420-0030': '650-0030', '420-0040': '650-0130' };
export const ACCRUAL_SOURCE = 'UTA';
/** A request whose bills the company owes: its cost stands. Rejected or withdrawn, it does not. */
export const COST_STANDS = new Set(['SUBMITTED', 'PART_PAID', 'PAID', 'CLOSED']);

export type UtilityLine = { account_code: string | null; amount_sen: number; bill_date: string | null; description: string | null; unit_id: string | null; sort: number };
type Req = { id: string; company_id: number; request_no: string; status: string };
type Booked = { id: string; je_no: string; entry_date: string; source_doc_no: string | null; reversed: boolean | null };
export type PlannedEntry = { docNo: string; entryDate: string; lines: RuleLine[] };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The month a bill is for, as its line names it ("Water 2026-11 9…"). */
const BILL_MONTH = /\b(20\d{2})-(0[1-9]|1[0-2])\b/;
const monthEnd = (y: number, m: number): string => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/** The day a line's cost is booked on: its bill date when that falls in the month the bill is for, else that month's
 *  last day; a line that names no month, its bill date. */
export function lineDate(l: Pick<UtilityLine, 'bill_date' | 'description'>): string | null {
  const raw = l.bill_date ? String(l.bill_date).slice(0, 10) : null;
  const d = raw && DAY.test(raw) ? raw : null;
  const m = BILL_MONTH.exec(l.description ?? '');
  if (!m) return d;
  if (d && d.slice(0, 7) === `${m[1]}-${m[2]}`) return d;
  return monthEnd(Number(m[1]), Number(m[2]));
}

const docNo = (req: Pick<Req, 'request_no'>, date: string) => `${req.request_no}/${date}`;

/**
 * The entries a request should hold: none unless its cost stands; else one per day its accrual lines are booked on,
 * each line Dr its kind's expense / Cr its accrual, with its unit. `openExpenses`: the expense accounts on the chart and
 * in use. A day before the ledger start is booked on the start.
 */
export function planUtilityCost(req: Pick<Req, 'request_no' | 'status'>, lines: readonly UtilityLine[], openExpenses: ReadonlySet<string>, ledgerStart: string | null): PlannedEntry[] {
  if (!COST_STANDS.has(req.status)) return [];
  const byDay = new Map<string, UtilityLine[]>();
  for (const l of [...lines].sort((a, b) => Number(a.sort) - Number(b.sort))) {
    const expense = l.account_code ? ACCRUAL_EXPENSE[l.account_code] : undefined;
    if (!expense || !openExpenses.has(expense) || !(Number(l.amount_sen) > 0)) continue;
    const day = lineDate(l);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), l]);
  }
  return [...byDay].map(([day, group]) => ({
    docNo: docNo(req, day),
    entryDate: ledgerStart && day < ledgerStart ? ledgerStart : day,
    lines: group.flatMap((l) => {
      const sen = Number(l.amount_sen);
      const tags = { department: 'rental' as const, unitId: l.unit_id ?? null, notes: l.description ?? null };
      return [{ accountCode: ACCRUAL_EXPENSE[l.account_code!]!, debitSen: sen, creditSen: 0, ...tags }, { accountCode: l.account_code!, debitSen: 0, creditSen: sen, ...tags }];
    }),
  }));
}

/** What an entry says, to compare one booked with one planned: its day and its lines, order aside. */
const shapeOf = (day: string, lines: Array<{ account: string; debit: number; credit: number; unit: string | null }>): string =>
  `${day.slice(0, 10)}|${lines.map((l) => `${l.account}:${l.debit}:${l.credit}:${l.unit ?? ''}`).sort().join(',')}`;

/**
 * Brings a request's cost entries in line with the request as it is now: what no longer matches is reversed on its own
 * day, what is missing is booked. Syncing again changes nothing. Throws on a failed read or a refused entry.
 */
export async function syncUtilityCost(sb: Db, requestId: string): Promise<{ posted: string[]; reversed: string[] }> {
  const { data: r, error: rErr } = await sb.from('payment_requests').select('id, company_id, request_no, status').eq('id', requestId).maybeSingle();
  if (rErr) throw new Error(rErr.message);
  if (!r) return { posted: [], reversed: [] };
  const req = r as Req;
  const { data: ls, error: lErr } = await sb.from('payment_request_lines').select('account_code, amount_sen, bill_date, description, unit_id, sort').eq('request_id', requestId);
  if (lErr) throw new Error(lErr.message);
  const lines = ((ls ?? []) as UtilityLine[]).filter((l) => l.account_code && ACCRUAL_EXPENSE[l.account_code]);
  const { data: had, error: hErr } = await sb.from('journal_entries').select('id, je_no, entry_date, source_doc_no, reversed')
    .eq('company_id', req.company_id).eq('source_type', ACCRUAL_SOURCE).like('source_doc_no', `${req.request_no}/%`);
  if (hErr) throw new Error(hErr.message);
  const booked = ((had ?? []) as Booked[]).filter((j) => !j.reversed);
  if (!lines.length && !booked.length) return { posted: [], reversed: [] };

  let planned: PlannedEntry[] = [];
  if (COST_STANDS.has(req.status) && lines.length) {
    const expenses = [...new Set(lines.map((l) => ACCRUAL_EXPENSE[l.account_code!]!))];
    const { data: chart, error: cErr } = await sb.from('accounts').select('account_code, is_active').eq('company_id', req.company_id).in('account_code', expenses);
    if (cErr) throw new Error(cErr.message);
    const open = new Set(((chart ?? []) as Array<{ account_code: string; is_active: boolean | null }>).filter((a) => a.is_active !== false).map((a) => a.account_code));
    const settings = await loadLedgerSettings(sb, req.company_id);
    if (!settings.ok) throw new Error('The ledger settings could not be read.');
    planned = await onUsersTeams(sb, req.company_id, planUtilityCost(req, lines, open, settings.settings.ledgerStartDate));
  }

  const shapes = new Map<string, string>();
  if (booked.length) {
    const { data: bl, error: bErr } = await sb.from('journal_entry_lines').select('journal_entry_id, account_code, debit_sen, credit_sen, unit_id').in('journal_entry_id', booked.map((j) => j.id));
    if (bErr) throw new Error(bErr.message);
    const byEntry = new Map<string, Array<{ account: string; debit: number; credit: number; unit: string | null }>>();
    for (const l of (bl ?? []) as Array<{ journal_entry_id: string; account_code: string; debit_sen: number; credit_sen: number; unit_id: string | null }>) {
      byEntry.set(l.journal_entry_id, [...(byEntry.get(l.journal_entry_id) ?? []), { account: l.account_code, debit: Number(l.debit_sen), credit: Number(l.credit_sen), unit: l.unit_id ?? null }]);
    }
    for (const j of booked) shapes.set(j.id, shapeOf(String(j.entry_date), byEntry.get(j.id) ?? []));
  }
  const wanted = new Map(planned.map((p) => [p.docNo, p]));
  const kept = new Set<string>();
  const reversed: string[] = [];
  const why = COST_STANDS.has(req.status) ? 'bill changed' : `request ${req.status.toLowerCase()}`;
  for (const j of booked) {
    const want = wanted.get(String(j.source_doc_no));
    const same = want && !kept.has(want.docNo)
      && shapes.get(j.id) === shapeOf(want.entryDate, want.lines.map((l) => ({ account: l.accountCode, debit: l.debitSen, credit: l.creditSen, unit: l.unitId ?? null })));
    if (same) { kept.add(want.docNo); continue; }
    const out = await reverseJournal(sb, {
      companyId: req.company_id, sourceType: ACCRUAL_SOURCE, jeId: j.id, onOriginalDate: true,
      narration: (o) => `Reversal of ${o.je_no}: utilities ${req.request_no} ${why}`,
    });
    if (!out.ok) throw new Error(`${j.je_no}: ${out.status}${out.reason ? ` ${out.reason}` : ''}`);
    reversed.push(j.je_no);
  }
  const posted: string[] = [];
  for (const p of planned) {
    if (kept.has(p.docNo)) continue;
    const out = await postJournal(sb, {
      companyId: req.company_id, entryDate: p.entryDate, sourceType: ACCRUAL_SOURCE, sourceDocNo: p.docNo,
      narration: `Utilities ${req.request_no}: expense against accrual`, lines: p.lines,
    });
    if (!out.ok) throw new Error(`${p.docNo}: ${out.status}${'reason' in out && out.reason ? ` ${out.reason}` : ''}`);
    if (out.status === 'posted') posted.push(out.jeNo);
  }
  return { posted, reversed };
}

/** After a request is sent, changed, paid or turned back: its cost brought in line. Logged, never thrown. */
export async function syncUtilityCostBestEffort(sb: Db, requestId: string): Promise<void> {
  try {
    await syncUtilityCost(sb, requestId);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(`[claims] request ${requestId}: utility cost entry not brought in line:`, (e as Error).message);
  }
}
