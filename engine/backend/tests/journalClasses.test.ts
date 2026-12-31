// The five journals (GL redesign item 7). Pinned:
//   • the fixed map (SI→SALES … STOCKADJ→GENERAL) and reversals following
//     their originals;
//   • the money-side documents split CASH vs BANK by the LINES they touch,
//     using the company's own CASH role — never a guess;
//   • the list endpoint labels every row and ?journal= filters on the label;
//   • ?withLines=1 (docs/bugs/0935) hands each entry its lines in order and
//     the references the GL page prints (Ref. 1 / Ref. 2), the plain list
//     staying as it was.

import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { classifyJournal } from '../src/acc/journal-class';

const CO = 2;

describe('classifyJournal', () => {
  const CASH = '320-0000';
  test('the fixed map, reversals riding with their originals', () => {
    expect(classifyJournal('SI', [], CASH)).toBe('SALES');
    expect(classifyJournal('SI_REVERSAL', [], CASH)).toBe('SALES');
    expect(classifyJournal('PI', [], CASH)).toBe('PURCHASE');
    expect(classifyJournal('CASHUP', [], CASH)).toBe('CASH');
    expect(classifyJournal('SETTLE', [], CASH)).toBe('BANK');
    expect(classifyJournal('SETTLEBANK', [], CASH)).toBe('BANK');
    expect(classifyJournal('SETTLEADJ_REVERSAL', [], CASH)).toBe('BANK');
    expect(classifyJournal('STOCKADJ', [], CASH)).toBe('GENERAL');
    expect(classifyJournal('MANUAL', [], CASH)).toBe('GENERAL');
    expect(classifyJournal('SOMETHING_NEW', ['310-0010'], CASH)).toBe('GENERAL');
  });

  test('money-side documents follow their lines: drawer = CASH, anything else = BANK', () => {
    expect(classifyJournal('SOPAY', ['320-0000', '300-0000'], CASH)).toBe('CASH');
    expect(classifyJournal('SOPAY', ['310-0010', '300-0000'], CASH)).toBe('BANK');
    expect(classifyJournal('SIPAY', ['326-0000', '300-0000'], CASH)).toBe('BANK');
    expect(classifyJournal('PV', ['900-A001', '320-0000'], CASH)).toBe('CASH');
    expect(classifyJournal('PV_REVERSAL', ['900-A001', '310-0010'], CASH)).toBe('BANK');
  });
});

describe('GET /accounting/journal-entries — labelled and filterable', () => {
  async function harness() {
    const sb = fakeSb({
      journal_entries: [
        { id: 'j1', je_no: 'JE-1', entry_date: '2026-08-01', source_type: 'PI', source_doc_no: 'PI-1', total_debit_sen: 100, total_credit_sen: 100, posted: true, reversed: false, company_id: CO },
        { id: 'j2', je_no: 'JE-2', entry_date: '2026-08-02', source_type: 'SOPAY', source_doc_no: 'p1', total_debit_sen: 200, total_credit_sen: 200, posted: true, reversed: false, company_id: CO },
      ],
      journal_entry_lines: [
        { journal_entry_id: 'j1', line_no: 2, account_code: '400-0000', debit_sen: 0, credit_sen: 100, party_name: 'ACME SDN BHD', notes: null, company_id: CO },
        { journal_entry_id: 'j1', line_no: 1, account_code: '601-0003', debit_sen: 100, credit_sen: 0, party_name: null, notes: 'Sofa fabric', company_id: CO },
        { journal_entry_id: 'j2', line_no: 1, account_code: '320-0000', debit_sen: 200, credit_sen: 0, party_name: null, notes: null, company_id: CO },
        { journal_entry_id: 'j2', line_no: 2, account_code: '300-0000', debit_sen: 0, credit_sen: 200, party_name: 'Ah Meng', notes: null, company_id: CO },
      ],
      acc_account_roles: [],
      purchase_invoices: [{ invoice_number: 'PI-1', company_id: CO, supplier_invoice_ref: 'INV-77' }],
    });
    const { journalEntriesList } = await import('../src/scm/routes/accounting');
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('supabase' as never, sb as never);
      c.set('companyId' as never, CO as never);
      c.set('houzsUser' as never, { name: 'T', permissions_set: ['scm.payment_voucher.post'] } as never);
      c.set('allowedCompanyIds' as never, [CO] as never);
      await next();
    });
    app.get('/accounting/journal-entries', journalEntriesList as never);
    return { app };
  }

  test('every row carries its journal_class', async () => {
    const { app } = await harness();
    const res = await app.request('/accounting/journal-entries');
    expect(res.status).toBe(200);
    const body = await res.json() as { journalEntries: Array<{ je_no: string; journal_class: string }> };
    const byNo = new Map(body.journalEntries.map((r) => [r.je_no, r.journal_class]));
    expect(byNo.get('JE-1')).toBe('PURCHASE');
    expect(byNo.get('JE-2')).toBe('CASH'); // a collection into the drawer
  }, 60_000);

  test('?withLines=1 groups: each entry carries its lines in line order and its references; the plain list carries neither', async () => {
    const { app } = await harness();
    const plain = await (await app.request('/accounting/journal-entries')).json() as { journalEntries: Array<Record<string, unknown>> };
    expect(plain.journalEntries[0]).not.toHaveProperty('lines');
    const res = await app.request('/accounting/journal-entries?withLines=1');
    expect(res.status).toBe(200);
    const body = await res.json() as { journalEntries: Array<{ je_no: string; doc: string | null; doc2: string | null; lines: Array<{ line_no: number; account_code: string; debit_sen: number; credit_sen: number; party_name: string | null; notes: string | null }> }> };
    const j1 = body.journalEntries.find((r) => r.je_no === 'JE-1')!;
    expect(j1.lines.map((l) => [l.line_no, l.account_code, l.debit_sen, l.credit_sen, l.party_name, l.notes])).toEqual([
      [1, '601-0003', 100, 0, null, 'Sofa fabric'], [2, '400-0000', 0, 100, 'ACME SDN BHD', null],
    ]);
    /* Ref. 1 is the document, Ref. 2 the supplier's own number — the GL page's rule, not a second one. */
    expect(j1.doc).toBe('PI-1');
    expect(j1.doc2).toBe('INV-77');
    const j2 = body.journalEntries.find((r) => r.je_no === 'JE-2')!;
    expect(j2.lines).toHaveLength(2);
    expect(j2.doc).toBeTruthy();
  });

  /* Conts (finance, 30 Dec 2026): the entries with a line for one unit or project, whole, newest first, paged. */
  test('?unit= and ?project= keep the entries with a line for it; each line names its unit and project', async () => {
    const entry = (n: number, day: string, type = 'MANUAL') => ({ id: `j${n}`, je_no: `JE-${n}`, entry_date: day, source_type: type, source_doc_no: null, narration: null, total_debit_sen: 1, total_credit_sen: 1, posted: true, reversed: false, company_id: CO });
    const line = (n: number, no: number, over: Row = {}) => ({ id: `l${n}-${no}`, journal_entry_id: `j${n}`, line_no: no, account_code: '601-0003', debit_sen: 1, credit_sen: 0, party_name: null, notes: null, unit_id: null, project_id: null, company_id: CO, ...over });
    const sb = fakeSb({
      journal_entries: [entry(1, '2026-11-01'), entry(2, '2026-11-30'), entry(3, '2026-11-15'), entry(4, '2026-12-05'), { ...entry(5, '2026-11-20'), company_id: 9 }],
      journal_entry_lines: [line(1, 1, { unit_id: 'u-1' }), line(1, 2), line(2, 1, { unit_id: 'u-1' }), line(2, 2, { unit_id: 'u-1' }), line(2, 3, { unit_id: 'u-2' }), line(3, 1, { project_id: 7 }), line(4, 1, { unit_id: 'u-1' }), line(5, 1, { unit_id: 'u-1', company_id: 9 })],
      acc_account_roles: [], conts_units: [{ id: 'u-1', building: 'SV2', unit_number: 'C-10-09', unit_code: null, main_unit_code: null }], projects: [{ id: 7, company_id: CO, code: 'P7', name: 'HARBOUR', building: null }],
    });
    const { journalEntriesList } = await import('../src/scm/routes/accounting');
    const app = new Hono();
    app.use('*', async (c, next) => { c.set('supabase' as never, sb as never); c.set('companyId' as never, CO as never); await next(); });
    app.get('/je', journalEntriesList as never);
    type Out = { total: number; journalEntries: Array<{ je_no: string; lines: Array<{ unit: string | null; project: string | null }> }> };
    const ask = async (qs: string) => (await (await app.request(`/je?withLines=1&from=2026-11-01&to=2026-11-30&${qs}`)).json()) as Out;
    const u1 = await ask('page=0&pageSize=50&unit=u-1');
    expect([u1.total, u1.journalEntries.map((e) => e.je_no)]).toEqual([2, ['JE-2', 'JE-1']]);
    expect(u1.journalEntries[0]!.lines.map((l) => l.unit)).toEqual(['SV2 C-10-09', 'SV2 C-10-09', 'u-2']);
    const second = await ask('page=1&pageSize=1&unit=u-1');
    expect([second.total, second.journalEntries.map((e) => e.je_no)]).toEqual([2, ['JE-1']]);
    const p7 = await ask('project=7');
    expect(p7.journalEntries.map((e) => [e.je_no, e.lines[0]!.project])).toEqual([['JE-3', 'HARBOUR']]);
    expect((await ask('page=0&unit=u-none')).total).toBe(0);
    expect((await app.request('/je?project=abc')).status).toBe(400);
  });

  test('?journal= filters on the label', async () => {
    const { app } = await harness();
    const res = await app.request('/accounting/journal-entries?journal=PURCHASE');
    const body = await res.json() as { journalEntries: Array<{ je_no: string }> };
    expect(body.journalEntries.map((r) => r.je_no)).toEqual(['JE-1']);
  });
});
