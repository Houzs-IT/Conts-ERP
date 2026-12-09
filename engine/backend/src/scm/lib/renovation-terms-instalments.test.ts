import { describe, expect, it } from 'vitest';
import { matchesTermTemplate, setContractInstalments } from './renovation-terms';
import { normaliseInstalments, type NormInstalment } from './renovation-validate';
import type { RenoDb } from './renovation-db';
import type { RenoActor } from './renovation-quotation';

const actor = { companyId: 1, name: 'Tester' } as RenoActor;
const rows: NormInstalment[] = [
  { seq: 1, label: 'Deposit', pctBp: 4000, description: '', stageCode: null, trigger: 'so_confirmed' },
  { seq: 2, label: 'Balance', pctBp: 6000, description: '', stageCode: null, trigger: 'so_confirmed' },
];

const fakeDb = (opts: { live: boolean; billed: number; isBilledInAutoCount?: boolean; hasRecordedPayment?: boolean; hasSavedTerms?: boolean; savedSeqs?: number[] }) => {
  const statements: string[] = [];
  const db = {
    q: async (sql: string) => {
      statements.push(sql);
      if (/^select seq from scm.reno_doc_instalments/.test(sql)) return (opts.savedSeqs ?? []).map((seq) => ({ seq }));
      if (/mfg_sales_order_payments/.test(sql)) return opts.hasRecordedPayment && opts.hasSavedTerms ? [{ doc_no: 'SO-1' }] : [];
      if (/from scm\.mfg_sales_orders/.test(sql)) return opts.live ? [{ doc_no: 'SO-1' }] : [];
      if (/reno_instalment_bills/.test(sql)) return [{ n: opts.billed }];
      if (/reno_so_contracts/.test(sql)) return opts.isBilledInAutoCount ? [{ doc_no: 'SO-1' }] : [];
      return [];
    },
  } as unknown as RenoDb;
  return { db, statements };
};

describe('setContractInstalments', () => {
  it('refuses a missing or cancelled order with 404', async () => {
    const { db } = fakeDb({ live: false, billed: 0 });
    await expect(setContractInstalments(db, actor, 'SO-1', rows)).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('refuses an order with a billed instalment with 409', async () => {
    const { db, statements } = fakeDb({ live: true, billed: 1 });
    await expect(setContractInstalments(db, actor, 'SO-1', rows)).rejects.toMatchObject({ status: 409, code: 'already_billed' });
    expect(statements.some((sql) => /delete from/.test(sql))).toBe(false);
  });

  it('refuses an order AutoCount invoiced before go-live with 409', async () => {
    const { db, statements } = fakeDb({ live: true, billed: 0, isBilledInAutoCount: true });
    await expect(setContractInstalments(db, actor, 'SO-1', rows)).rejects.toMatchObject({ status: 409, code: 'billed_before_golive' });
    expect(statements.some((sql) => /delete from/.test(sql))).toBe(false);
  });

  it('refuses changing saved terms on an order with a recorded payment with 409', async () => {
    const { db, statements } = fakeDb({ live: true, billed: 0, hasRecordedPayment: true, hasSavedTerms: true });
    await expect(setContractInstalments(db, actor, 'SO-1', rows)).rejects.toMatchObject({ status: 409, code: 'payment_recorded' });
    expect(statements.some((sql) => /delete from/.test(sql))).toBe(false);
  });

  it('after a payment, finance changes the split in place: no row deleted or added', async () => {
    const { db, statements } = fakeDb({ live: true, billed: 0, hasRecordedPayment: true, hasSavedTerms: true, savedSeqs: [1, 2] });
    await expect(setContractInstalments(db, actor, 'SO-1', rows, true, true)).resolves.toEqual({ soDocNo: 'SO-1', instalments: 2 });
    expect(statements.some((sql) => /delete from|insert into scm.reno_doc_instalments/.test(sql))).toBe(false);
    expect(statements.filter((sql) => /update scm.reno_doc_instalments/.test(sql))).toHaveLength(2);
  });

  it('after a payment, a different number of instalments is refused', async () => {
    const { db, statements } = fakeDb({ live: true, billed: 0, hasRecordedPayment: true, hasSavedTerms: true, savedSeqs: [1, 2, 3] });
    await expect(setContractInstalments(db, actor, 'SO-1', rows, true, true)).rejects.toMatchObject({ status: 409, code: 'payment_recorded_rows' });
    expect(statements.some((sql) => /update scm.reno_doc_instalments/.test(sql))).toBe(false);
  });

  it('after a payment, a billed order is still refused', async () => {
    const { db } = fakeDb({ live: true, billed: 1, hasRecordedPayment: true, hasSavedTerms: true, savedSeqs: [1, 2] });
    await expect(setContractInstalments(db, actor, 'SO-1', rows, true, true)).rejects.toMatchObject({ status: 409, code: 'already_billed' });
  });

  it('sets the first terms on an order with a recorded payment and no terms yet', async () => {
    const { db } = fakeDb({ live: true, billed: 0, hasRecordedPayment: true, hasSavedTerms: false });
    await expect(setContractInstalments(db, actor, 'SO-1', rows)).resolves.toEqual({ soDocNo: 'SO-1', instalments: 2 });
  });

  it('refuses an empty list with 422', async () => {
    const { db } = fakeDb({ live: true, billed: 0 });
    await expect(setContractInstalments(db, actor, 'SO-1', [])).rejects.toMatchObject({ status: 422, code: 'empty_terms' });
  });

  it('replaces the rows on the happy path', async () => {
    const { db, statements } = fakeDb({ live: true, billed: 0 });
    await expect(setContractInstalments(db, actor, 'SO-1', rows)).resolves.toEqual({ soDocNo: 'SO-1', instalments: 2 });
    const deleteAt = statements.findIndex((sql) => /delete from scm\.reno_doc_instalments/.test(sql));
    const insertAt = statements.findIndex((sql) => /insert into scm\.reno_doc_instalments/.test(sql));
    expect(deleteAt).toBeGreaterThan(-1);
    expect(insertAt).toBeGreaterThan(deleteAt);
  });
});

describe('instalment percentages', () => {
  it('refuses a split that does not total 100%', () => {
    expect(normaliseInstalments([{ ...rows[0], pctBp: 3000 }, rows[1]]).ok).toBe(false);
  });
  it('accepts a split that totals 100%', () => {
    expect(normaliseInstalments(rows).ok).toBe(true);
  });
});

describe('matchesTermTemplate', () => {
  const templates = [{ lines: [{ label: 'Deposit', pctBp: 4000 }, { label: 'Balance', pctBp: 6000 }] }];
  it('matches the same percentages and labels in order', () => {
    expect(matchesTermTemplate(rows, templates)).toBe(true);
  });
  it('matches labels ignoring case and surrounding spaces', () => {
    expect(matchesTermTemplate([{ ...rows[0], label: ' deposit ' }, { ...rows[1], label: 'BALANCE' }], templates)).toBe(true);
  });
  it('refuses a different percentage', () => {
    expect(matchesTermTemplate([{ ...rows[0], pctBp: 5000 }, { ...rows[1], pctBp: 5000 }], templates)).toBe(false);
  });
  it('refuses a different label', () => {
    expect(matchesTermTemplate([{ ...rows[0], label: 'Booking' }, rows[1]], templates)).toBe(false);
  });
  it('refuses a different row count', () => {
    expect(matchesTermTemplate([rows[0]], templates)).toBe(false);
  });
});
