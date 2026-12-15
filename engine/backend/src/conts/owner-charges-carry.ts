// Conts only (not part of Houzs's code): a posted payment voucher whose lines are changed rebuilds its journal lines in
// place, the same entry and number (payment-vouchers.ts updatePvLinesHandler; chew, 2 Dec 2026: "我要什么阶段都可以改").
// What finance charged owners on those lines (Maintenance spend, Paid by finance: scm.ledger_owner_charges, migration
// 0440) moves to the rebuilt lines in the same transaction, so the O2 charges and deductions it made stay as they are.
// 0440 checks a charge's line at commit for this. A change that takes a charged line off its account or amount is
// refused: finance removes those charges first, then changes the line.
import { fmtSen } from '../scm/shared/format';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
type Db = any;

export type ChargeMove = { from: string; to: string };
type Row = Record<string, unknown>;
type JournalLine = { id: string; line_no: number | string; account_code: string; debit_sen: number | string | null };

/* Before 0440: no charges anywhere. */
const notThere = (e: unknown): boolean => ['42P01', '42703', 'PGRST205'].includes(String((e as { code?: unknown } | null)?.code ?? ''));
const newId = (): string => crypto.randomUUID();

/** The entry's charged lines matched to the rebuilt rows: the same account and amount, the same line number first.
 *  When there is any, every rebuilt row is given its id, so the charges can be moved onto it. */
export async function carryOwnerCharges(sb: Db, jeId: string, rows: Row[]):
  Promise<{ ok: true; rows: Row[]; moves: ChargeMove[] } | { ok: false; message: string }> {
  const lines = await sb.from('journal_entry_lines').select('id, line_no, account_code, debit_sen').eq('journal_entry_id', jeId);
  if (lines.error) throw new Error(`owner charges: journal lines: ${String((lines.error as { message?: unknown }).message)}`);
  const old = (lines.data ?? []) as JournalLine[];
  if (!old.length) return { ok: true, rows, moves: [] };
  const charges = await sb.from('ledger_owner_charges').select('line_id').in('line_id', old.map((l) => String(l.id)));
  if (charges.error) {
    if (notThere(charges.error)) return { ok: true, rows, moves: [] };
    throw new Error(`owner charges: ${String((charges.error as { message?: unknown }).message)}`);
  }
  const charged = new Set(((charges.data ?? []) as Array<{ line_id: string }>).map((c) => String(c.line_id)));
  if (!charged.size) return { ok: true, rows, moves: [] };

  const withIds: Row[] = rows.map((r) => ({ id: newId(), ...r }));
  const taken = new Set<number>();
  const moves: ChargeMove[] = [];
  for (const line of old.filter((l) => charged.has(String(l.id))).sort((a, b) => Number(a.line_no) - Number(b.line_no))) {
    const fits = (r: Row, i: number) => !taken.has(i) && String(r.account_code) === String(line.account_code)
      && Number(r.debit_sen ?? 0) === Number(line.debit_sen ?? 0);
    let at = withIds.findIndex((r, i) => fits(r, i) && Number(r.line_no) === Number(line.line_no));
    if (at < 0) at = withIds.findIndex(fits);
    if (at < 0) {
      return {
        ok: false,
        message: `Journal line ${String(line.line_no)}, ${fmtSen(Number(line.debit_sen ?? 0))} on ${line.account_code}, has owners charged for it on `
          + 'Maintenance spend, and this change takes it off that account. Remove those charges there first (Paid by finance), then change the line.',
      };
    }
    taken.add(at);
    moves.push({ from: String(line.id), to: String(withIds[at]!.id) });
  }
  return { ok: true, rows: withIds, moves };
}
