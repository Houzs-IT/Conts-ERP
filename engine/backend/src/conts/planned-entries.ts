// ----------------------------------------------------------------------------
// Entries the system keeps in line with its records: each planned one is compared with the one booked under the same
// source document. What no longer says the same is reversed on its own day, so its month nets to nothing, and booked
// again. Used for what owners are owed (owner-bills.ts, owner-invoices.ts), for a month's other entries (month-entries.ts)
// and for the month a long-term rent is income in (receipt-rents.ts).
// ----------------------------------------------------------------------------
import { postJournal, reverseJournal } from '../acc/engine';
import { DEFAULT_DEPARTMENT, type RuleLine } from '../acc/rules';
import { dayText } from '../scm/lib/date-coerce';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export type PlannedEntry = { docNo: string; entryDate: string; narration: string; lines: RuleLine[] };
export type BookedEntry = { jeId: string; jeNo: string; docNo: string; entryDate: string; lines: RuleLine[] };

/** What a source holds now, without the reversed entries: all of it, one document's, or those of the documents `under` one. */
export async function bookedEntries(sb: any, companyId: number, sourceType: string, of?: string | { under: string }): Promise<BookedEntry[]> {
  const read = await paginateAll<Record<string, any>>((from, to) => {
    const q = sb.from('journal_entries').select('id, je_no, entry_date, source_doc_no, posted, reversed').eq('company_id', companyId).eq('source_type', sourceType);
    return (of === undefined ? q : typeof of === 'string' ? q.eq('source_doc_no', of) : q.like('source_doc_no', `${of.under}%`)).order('id').range(from, to);
  });
  if (read.error) throw new Error(`journal entries: ${read.error.message}`);
  const live = (read.data ?? []).filter((j) => j.posted && !j.reversed);
  const lines = await chunkIn<Record<string, any>>(live.map((j) => String(j.id)), (part, from, to) => sb.from('journal_entry_lines')
    .select('journal_entry_id, line_no, account_code, debit_sen, credit_sen, notes, department, sub_department_id, project_id, unit_id')
    .in('journal_entry_id', part).order('journal_entry_id').order('line_no').range(from, to));
  if (lines.error) throw new Error(`journal lines: ${lines.error.message}`);
  const linesOf = new Map<string, RuleLine[]>();
  for (const l of lines.data) {
    const key = String(l.journal_entry_id);
    linesOf.set(key, [...(linesOf.get(key) ?? []), {
      accountCode: l.account_code, debitSen: Number(l.debit_sen), creditSen: Number(l.credit_sen), notes: l.notes ?? null, department: l.department ?? null,
      subDepartmentId: l.sub_department_id ?? null, projectId: l.project_id != null ? Number(l.project_id) : null, unitId: l.unit_id ?? null,
    }]);
  }
  return live.map((j) => ({ jeId: String(j.id), jeNo: String(j.je_no), docNo: String(j.source_doc_no ?? ''), entryDate: dayText(j.entry_date), lines: linesOf.get(String(j.id)) ?? [] }));
}

/** What an entry says: its day, and each line's account, sides and tags. Not its words, nor the order of its lines. */
const saying = (e: Pick<PlannedEntry, 'entryDate' | 'lines'>): string => `${e.entryDate}|${e.lines
  .map((l) => [l.accountCode, l.debitSen, l.creditSen, l.department ?? DEFAULT_DEPARTMENT, l.subDepartmentId ?? '', l.projectId ?? '', l.unitId ?? ''].join(':')).sort().join(',')}`;
export const saysTheSame = (planned: PlannedEntry, booked: BookedEntry): boolean => planned.docNo === booked.docNo && saying(planned) === saying(booked);

/** Takes an entry back on its own day. Throws when it cannot. */
export async function takeBack(sb: any, companyId: number, sourceType: string, entry: BookedEntry, why: string): Promise<void> {
  const out = await reverseJournal(sb, { companyId, sourceType, jeId: entry.jeId, onOriginalDate: true, narration: (o) => `Reversal of ${o.je_no}: ${why}` });
  if (!out.ok) throw new Error(`${entry.jeNo}: ${out.reason ?? out.status}`);
}

/** Posts a planned entry. Throws with the ledger's reason when it refuses it. */
export async function book(sb: any, companyId: number, sourceType: string, plan: PlannedEntry): Promise<void> {
  const out = await postJournal(sb, { companyId, entryDate: plan.entryDate, sourceType, sourceDocNo: plan.docNo, narration: plan.narration, lines: plan.lines });
  if (!out.ok) throw new Error(`${plan.docNo}: ${out.reason ?? out.status}`);
}

/** Brings a source's entries (`booked`) in line with the planned ones: what changed or is gone is taken back on its own
 *  day (`why`), what is missing is booked. In line already, it writes nothing. */
export async function bringInLine(tx: any, companyId: number, sourceType: string, booked: readonly BookedEntry[], planned: readonly PlannedEntry[], why: string): Promise<void> {
  const wanted = new Map(planned.map((p) => [p.docNo, p])), kept = new Set<string>();
  for (const had of booked) {
    const want = wanted.get(had.docNo);
    if (want && !kept.has(had.docNo) && saysTheSame(want, had)) kept.add(had.docNo);
    else await takeBack(tx, companyId, sourceType, had, why);
  }
  for (const p of planned) if (!kept.has(p.docNo)) await book(tx, companyId, sourceType, p);
}
