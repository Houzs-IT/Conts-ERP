import { describe, expect, it } from 'vitest';
import { parseSignedPayments, setSignedPaymentTerms } from './renovation-signed-terms';
import type { RenoDb } from './renovation-db';
import type { RenoActor } from './renovation-quotation';

const actor = { companyId: 1, name: 'Tester' } as RenoActor;
const insts = [3000, 3000, 4000].map((pctBp, i) => ({
  id: `i${i + 1}`, so_doc_no: 'SO-1', seq: i + 1, label: `Payment ${i + 1}`, pct_bp: pctBp, amount_sen: null, description: '', stage_code: null, trigger: 'manual',
}));
const billOf = (seq: number, amountSen: number) => ({
  so_doc_no: 'SO-1', instalment_id: `i${seq}`, seq, kind: 'INVOICE', amount_sen: amountSen, invoice_date: '2026-12-01', invoice_number: `SI-${seq}`,
  sales_invoice_id: `si-${seq}`, note_number: null, credit_note_id: null, paid_sen: 0, si_status: 'SENT', cn_status: null,
});

const fakeDb = (opts: { status?: string; billedSeqs?: number[] } = {}) => {
  const writes: Array<{ sql: string; params: readonly unknown[] }> = [];
  const status = opts.status ?? 'RENO_CONFIRMED';
  const db = {
    q: async (sql: string, params: readonly unknown[] = []) => {
      if (/^\s*(update|insert|delete)/.test(sql)) {
        writes.push({ sql, params });
        return [];
      }
      if (/for update of o/.test(sql)) return [{ doc_no: 'SO-1', status, so_kind: 'RENOVATION', contract_version: 1 }];
      if (/as revised_sen/.test(sql)) return [{ doc_no: 'SO-1', status, original_contract_sen: 100_000, revised_sen: 100_000, billed_before_golive_sen: 0 }];
      if (/from scm\.reno_doc_instalments/.test(sql)) return insts;
      if (/from scm\.reno_instalment_bills b/.test(sql)) return (opts.billedSeqs ?? []).map((seq) => billOf(seq, 30_000));
      return [];
    },
  } as unknown as RenoDb;
  return { db, writes };
};

const sent = (amounts: Record<number, number>) => Object.entries(amounts).map(([seq, amountSen]) => ({ seq: Number(seq), amountSen, description: '' }));

describe('setSignedPaymentTerms', () => {
  it('keeps the billed row and writes the new amounts in place', async () => {
    const { db, writes } = fakeDb({ billedSeqs: [1] });
    await expect(setSignedPaymentTerms(db, actor, 'SO-1', sent({ 2: 45_000, 3: 25_000 }))).resolves.toEqual({ soDocNo: 'SO-1', instalments: 3 });
    const updates = writes.filter((w) => /update scm\.reno_doc_instalments/.test(w.sql));
    expect(updates.map((w) => w.params.slice(1, 4))).toEqual([[1, 30_000], [2, 45_000, 4500], [3, 25_000, 2500]]);
    expect(writes.some((w) => /delete from|insert into scm\.reno_doc_instalments/.test(w.sql))).toBe(false);
    expect(writes.some((w) => /mfg_so_audit_log/.test(w.sql))).toBe(true);
  });

  it.each([
    ['payments that do not add up', { billedSeqs: [1] }, { 2: 45_000, 3: 20_000 }, 422, 'terms_total'],
    ['a billed payment sent', { billedSeqs: [1] }, { 1: 30_000, 2: 45_000, 3: 25_000 }, 409, 'terms_changed'],
    ['every payment invoiced', { billedSeqs: [1, 2, 3] }, { 3: 25_000 }, 409, 'all_invoiced'],
    ['a cancelled order', { status: 'CANCELLED' }, { 1: 100_000 }, 409, 'contract_cancelled'],
  ])('refuses %s and writes nothing', async (_name, opts, amounts, status, code) => {
    const { db, writes } = fakeDb(opts);
    await expect(setSignedPaymentTerms(db, actor, 'SO-1', sent(amounts))).rejects.toMatchObject({ status, code });
    expect(writes).toEqual([]);
  });
});

describe('parseSignedPayments', () => {
  it('refuses an empty list, a repeated number and a negative amount, and takes RM 0', () => {
    for (const input of [[], sent({ 1: -1 }), [...sent({ 1: 5 }), ...sent({ 1: 5 })]]) expect(() => parseSignedPayments(input)).toThrow();
    expect(() => parseSignedPayments(sent({ 1: 0 }))).not.toThrow();
  });
});
