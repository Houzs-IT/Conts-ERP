/* The history of an AP invoice and of a hand-written journal (owner, 28 Dec 2026: before anybody changes an odd entry,
   find out who entered it), on the real routes. Pinned:
     · each change keeps one row: the person signed in, never the shared account every call runs as, and from what to what;
     · when the history cannot be written, the change is refused and nothing moves;
     · what was refused, was rolled back or changed nothing keeps no row;
     · a posted journal edited is two rows: the old one reversed, the one that replaces it entered. */
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import { AUDIT_UNAVAILABLE_ERROR } from '../scm/lib/entity-audit';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../scm/middleware/auth';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
const { apInvoices } = await import('../scm/routes/ap-invoices');
const { journalEntryCreateHandler, journalEntryDiscardHandler, journalEntryReverseHandler, postJournalEntryHandler } = await import('../scm/routes/accounting');
const { journalEntryEdit } = await import('../scm/routes/accounting-journal-edit');
const { trailOf } = await import('./books-history');

const CO = 1;
const AINA = { id: 41, name: 'Aina', email: 'aina@example.test' }, BEN = { id: 42, name: 'Ben', email: 'ben@example.test' };
const acct = (account_code: string, account_type = 'EXPENSE', over: Row = {}): Row => ({ company_id: CO, account_code, account_name: account_code, account_type, parent_code: null, is_active: true, special_type: null, ...over });
const sub = (id: string, department: string, name: string, fixed_key: string | null, sort: number): Row => ({ id, company_id: CO, department, name, fixed_key, staff_department_id: null, active: true, sort, reno_review: false });

function world() {
  const sb = publicTablesOnly(fakeSb({
    accounts: [acct('900-A001'), acct('900-A002'), acct('310-0010', 'ASSET'), acct('400-0000', 'LIABILITY', { special_type: 'SCC' })],
    suppliers: [{ id: 'S1', company_id: CO, code: '400-K001', name: 'KOMODO TRADING', control_account: null }, { id: 'S2', company_id: CO, code: '400-O001', name: 'ORCHID SUPPLIES', control_account: null }],
    staff: [{ id: 'staff-aina', user_id: 41 }, { id: 'staff-ben', user_id: 42 }],
    projects: [{ id: 7, company_id: CO, code: 'P7', name: 'SHOWROOM', funding: 'internal', internal_department: 'rental' }],
    conts_units: [{ id: 'u-1', building: 'TOWER', unit_code: 'A-01', unit_number: null }],
    acc_sub_departments: [sub('general', 'rental', 'Rental (general)', 'rental_general', 0), sub('clean', 'rental', 'Cleaning', null, 1), sub('reno', 'supply', 'Renovation (Dream Crafter)', 'dreamcrafter', 0), sub('company', 'shared', 'Company', 'company', 0)],
    acc_account_roles: [], acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }],
    ap_invoices: [], ap_invoice_lines: [], purchase_invoices: [], journal_entries: [], journal_entry_lines: [], entity_audit_log: [],
  }), ['projects', 'conts_units']);
  let writable = true;
  sb.rpcHandlers.entity_audit_writable = () => writable;
  let person = AINA;
  const app = new Hono<any>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb); c.set('companyId', CO); c.set('allowedCompanyIds', [CO]); c.set('companies', [{ id: CO, code: 'HC', name: 'HOUSE' }]); c.set('companyCode', 'HC');
    c.set('user', { id: SCM_SYSTEM_STAFF_ID } as any);
    c.set('houzsUser', { ...person, permissions_set: new Set(['create', 'write', 'post', 'cancel'].map((k) => `scm.payment_voucher.${k}`)) });
    await next();
  });
  app.route('/ap-invoices', apInvoices);
  app.post('/journal-entries', journalEntryCreateHandler);
  app.put('/journal-entries/:id', journalEntryEdit);
  app.post('/journal-entries/:id/post', postJournalEntryHandler);
  app.post('/journal-entries/:id/reverse', journalEntryReverseHandler);
  app.delete('/journal-entries/:id', journalEntryDiscardHandler);
  const send = async (who: typeof AINA, method: string, path: string, body?: unknown) => {
    person = who;
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, {});
    return { status: res.status, body: (await res.json()) as any };
  };
  return {
    sb, send, close: () => { writable = false; },
    /** The rows as a reader sees them: who, what, on which one, and field: from -> to. */
    history: () => sb.tables.entity_audit_log.map((r) => ({
      who: r.actor_name_snapshot, did: r.action, no: r.entity_doc_no, ...(r.note ? { note: r.note } : {}),
      changed: Object.fromEntries((r.field_changes as Array<{ field: string; from: unknown; to: unknown }>).map((f) => [f.field, `${f.from ?? ''} -> ${f.to ?? ''}`])),
    })),
    /** Every table but the history itself. */
    books: () => JSON.stringify({ ...sb.tables, entity_audit_log: [] }),
  };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T03:00:00Z')); vi.spyOn(console, 'error').mockImplementation(() => {}); });

const BILL = {
  supplierId: 'S1', supplierInvoiceRef: 'K-88', invoiceDate: '2026-12-01', dueDate: '2026-12-31',
  lines: [{ description: 'Rent', debitAccountCode: '900-A001', amountSen: 120_000, department: 'rental', unitId: 'u-1' }, { description: 'Service', debitAccountCode: '900-A002', amountSen: 8_000, department: 'supply' }],
};

const line = (over: Row = {}) => ({ ...BILL.lines[1], ...over });
const JOURNAL = {
  entryDate: '2026-12-02', narration: 'Rent to accrue', sourceDocNo: 'M-1',
  lines: [{ accountCode: '900-A001', debitSen: 5_000, creditSen: 0, notes: 'Rent', subDepartmentId: 'general', unitId: 'u-1' }, { accountCode: '310-0010', debitSen: 0, creditSen: 5_000 }],
};
const bill = async (w: ReturnType<typeof world>, body: Row = BILL) => (await w.send(AINA, 'POST', '/ap-invoices', body)).body.invoice.id as string;
const journal = async (w: ReturnType<typeof world>, body: Row = JOURNAL) => (await w.send(AINA, 'POST', '/journal-entries', body)).body.journalEntry.id as string;

describe('an AP invoice', () => {
  test('entered, changed, posted, changed again, cancelled: a row each, with the person and from what to what', async () => {
    const w = world();
    const id = await bill(w);
    await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, { ...BILL, supplierId: 'S2', dueDate: null, lines: [{ ...BILL.lines[0], amountSen: 130_000, projectId: 7 }, BILL.lines[1]] });
    await w.send(AINA, 'POST', `/ap-invoices/${id}/post`);
    await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, { notes: 'Paid late' });
    await w.send(BEN, 'POST', `/ap-invoices/${id}/cancel`);
    const no = 'HC-API-2612-001';
    expect(w.history()).toEqual([
      { who: 'Aina', did: 'CREATE', no, changed: {
        status: ' -> DRAFT', supplier: ' -> KOMODO TRADING', supplierInvoiceRef: ' -> K-88', kind: ' -> Formal invoice', invoiceDate: ' -> 2026-12-01', dueDate: ' -> 2026-12-31', totalSen: ' -> 128000', lineCount: ' -> 2',
      } },
      { who: 'Ben', did: 'UPDATE', no, changed: {
        supplier: 'KOMODO TRADING -> ORCHID SUPPLIES', dueDate: '2026-12-31 -> ', totalSen: '128000 -> 138000', 'line1.amountSen': '120000 -> 130000', 'line1.project': ' -> SHOWROOM',
      } },
      { who: 'Aina', did: 'POST', no, changed: { status: 'DRAFT -> POSTED', jeNo: ' -> JE-2612-0001' } },
      { who: 'Ben', did: 'UPDATE', no, changed: { notes: ' -> Paid late', jeNo: ' -> JE-2612-0003' } },
      { who: 'Ben', did: 'CANCEL', no, changed: { status: 'POSTED -> CANCELLED', reversalJeNo: ' -> JE-2612-0004' } },
    ]);
    /* The person's own staff row, not the shared account the bill itself is stamped with. */
    expect(w.sb.tables.ap_invoices[0]!.created_by).toBe(SCM_SYSTEM_STAFF_ID);
    expect(w.sb.tables.entity_audit_log.map((r) => [r.entity_type, r.entity_id, r.company_id, r.actor_id, r.status_snapshot])).toEqual([
      ['AP_INVOICE', id, CO, 'staff-aina', 'DRAFT'], ['AP_INVOICE', id, CO, 'staff-ben', 'DRAFT'], ['AP_INVOICE', id, CO, 'staff-aina', 'POSTED'], ['AP_INVOICE', id, CO, 'staff-ben', 'POSTED'], ['AP_INVOICE', id, CO, 'staff-ben', 'CANCELLED'],
    ]);
  });

  test('a line added or taken out in the middle reads as that line alone, named as the screens name it', async () => {
    const w = world();
    const id = await bill(w);
    const three = [BILL.lines[0], line({ description: 'Lock', debitAccountCode: '900-A001', amountSen: 900, department: 'rental', subDepartmentId: 'clean', unitId: 'u-1' }), BILL.lines[1]];
    await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, { lines: three });
    await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, { lines: BILL.lines });
    const [, added, gone] = w.history();
    expect(added!.changed).toEqual({
      totalSen: '128000 -> 128900', lineCount: '2 -> 3',
      'line2.account': ' -> 900-A001', 'line2.description': ' -> Lock', 'line2.amountSen': ' -> 900', 'line2.department': ' -> Cleaning', 'line2.unit': ' -> TOWER A-01',
    });
    expect(gone!.changed).toMatchObject({ totalSen: '128900 -> 128000', lineCount: '3 -> 2', 'line2.account': '900-A001 -> ', 'line2.unit': 'TOWER A-01 -> ' });
    expect(Object.keys(gone!.changed).filter((k) => /^line[13]/.test(k))).toEqual([]);
  });

  test('a long change says how much of it is not listed', async () => {
    const w = world();
    const forty = (over: Row) => Array.from({ length: 40 }, () => line(over));
    const id = await bill(w, { ...BILL, lines: forty({ amountSen: 100 }) });
    await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, { lines: forty({ amountSen: 200, description: 'Fee', debitAccountCode: '900-A001' }) });
    expect(w.history()[1]).toMatchObject({ did: 'UPDATE', note: '20 more line changes are not listed' });
    expect(Object.keys(w.history()[1]!.changed)).toHaveLength(101);
  });

  test('refused, rolled back, or nothing to do: no row', async () => {
    const w = world();
    const id = await bill(w);
    expect((await w.send(BEN, 'POST', '/ap-invoices', BILL)).status).toBe(409); // the same supplier number again
    expect((await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, BILL)).status).toBe(200); // as it was
    await w.send(AINA, 'POST', `/ap-invoices/${id}/post`);
    expect((await w.send(BEN, 'POST', `/ap-invoices/${id}/post`)).body.status).toBe('already_posted');
    /* The bill's supplier side cannot be booked any more: the edit goes back whole. */
    w.sb.tables.accounts.find((a) => a.account_code === '400-0000')!.is_active = false;
    expect((await w.send(BEN, 'PATCH', `/ap-invoices/${id}`, { notes: 'Not kept' })).status).toBe(500);
    w.sb.tables.accounts.find((a) => a.account_code === '400-0000')!.is_active = true;
    expect(w.sb.tables.ap_invoices[0]!.notes).toBeNull();
    await w.send(AINA, 'POST', `/ap-invoices/${id}/cancel`);
    await w.send(BEN, 'POST', `/ap-invoices/${id}/cancel`);
    expect(w.history().map((r) => `${r.who} ${r.did}`)).toEqual(['Aina CREATE', 'Aina POST', 'Aina CANCEL']);
  });
});

describe('a hand-written journal', () => {
  test('entered, changed, posted, then thrown away or reversed: a row each', async () => {
    const w = world();
    const id = await journal(w);
    await w.send(BEN, 'PUT', `/journal-entries/${id}`, { ...JOURNAL, narration: 'Rent, December', lines: [{ ...JOURNAL.lines[0], debitSen: 6_000 }, { ...JOURNAL.lines[1], creditSen: 6_000, notes: 'Bank' }] });
    await w.send(AINA, 'POST', `/journal-entries/${id}/post`);
    await w.send(BEN, 'POST', `/journal-entries/${id}/reverse`);
    const other = await journal(w, { ...JOURNAL, sourceDocNo: 'M-2' });
    await w.send(BEN, 'DELETE', `/journal-entries/${other}`);
    const no = 'JE-2612-0001';
    expect(w.history()).toEqual([
      { who: 'Aina', did: 'CREATE', no, changed: { status: ' -> DRAFT', entryDate: ' -> 2026-12-02', sourceDocNo: ' -> M-1', narration: ' -> Rent to accrue', totalSen: ' -> 5000', lineCount: ' -> 2' } },
      { who: 'Ben', did: 'UPDATE', no, changed: { narration: 'Rent to accrue -> Rent, December', totalSen: '5000 -> 6000', 'line1.debitSen': '5000 -> 6000', 'line2.creditSen': '5000 -> 6000', 'line2.description': ' -> Bank' } },
      { who: 'Aina', did: 'POST', no, changed: { status: 'DRAFT -> POSTED' } },
      { who: 'Ben', did: 'REVERSE', no, changed: { status: 'POSTED -> REVERSED', reversalJeNo: ' -> JE-2612-0002' } },
      expect.objectContaining({ who: 'Aina', did: 'CREATE', no: 'JE-2612-0003' }),
      /* What it said is kept: there is no page to open any more. */
      { who: 'Ben', did: 'DELETE', no: 'JE-2612-0003', changed: {
        status: 'DRAFT -> ', entryDate: '2026-12-02 -> ', sourceDocNo: 'M-2 -> ', narration: 'Rent to accrue -> ', totalSen: '5000 -> ', lineCount: '2 -> ',
        'line1.account': '900-A001 -> ', 'line1.description': 'Rent -> ', 'line1.debitSen': '5000 -> ', 'line1.department': 'Rental (general) -> ', 'line1.unit': 'TOWER A-01 -> ',
        'line2.account': '310-0010 -> ', 'line2.creditSen': '5000 -> ', 'line2.department': 'Renovation (Dream Crafter) -> ',
      } },
    ]);
    expect(w.sb.tables.entity_audit_log.map((r) => [r.entity_type, r.actor_id])).toEqual(['aina', 'ben', 'aina', 'ben', 'aina', 'ben'].map((p) => ['JOURNAL_ENTRY', `staff-${p}`]));
  });

  test('a posted one edited: the old entry says what replaced it, the new one who entered it and what is different', async () => {
    const w = world();
    const id = await journal(w);
    await w.send(AINA, 'POST', `/journal-entries/${id}/post`);
    const fresh = (await w.send(BEN, 'PUT', `/journal-entries/${id}`, { ...JOURNAL, lines: [{ ...JOURNAL.lines[0], accountCode: '900-A002' }, JOURNAL.lines[1]] })).body.journalEntry as Row;
    expect(w.history().slice(2)).toEqual([
      { who: 'Ben', did: 'REVERSE', no: 'JE-2612-0001', note: `Edited, replaced by ${fresh.je_no}`, changed: { status: 'POSTED -> REVERSED', reversalJeNo: ' -> JE-2612-0003' } },
      { who: 'Ben', did: 'CREATE', no: fresh.je_no, note: 'Edited from JE-2612-0001', changed: { status: ' -> POSTED', sourceDocNo: 'M-1 -> ', 'line1.account': '900-A001 -> 900-A002' } },
    ]);
    expect(w.sb.tables.entity_audit_log.map((r) => r.entity_id)).toEqual([id, id, id, fresh.id]);
  });

  test('refused, or nothing to do: no row', async () => {
    const w = world();
    const id = await journal(w);
    expect((await w.send(BEN, 'POST', '/journal-entries', { ...JOURNAL, lines: [JOURNAL.lines[0], JOURNAL.lines[0]] })).status).toBe(400); // does not balance
    expect((await w.send(BEN, 'PUT', `/journal-entries/${id}`, JOURNAL)).status).toBe(200); // as it was
    await w.send(AINA, 'POST', `/journal-entries/${id}/post`);
    expect((await w.send(BEN, 'POST', `/journal-entries/${id}/post`)).status).toBe(409);
    expect((await w.send(BEN, 'DELETE', `/journal-entries/${id}`)).status).toBe(409); // posted: reversed instead
    await w.send(AINA, 'POST', `/journal-entries/${id}/reverse`);
    await w.send(BEN, 'POST', `/journal-entries/${id}/reverse`);
    expect(w.history().map((r) => `${r.who} ${r.did}`)).toEqual(['Aina CREATE', 'Aina POST', 'Aina REVERSE']);
  });

  test('when the entry itself cannot be read, its row still says who and when', async () => {
    const w = world();
    const from = w.sb.from;
    const sb = { ...w.sb, from: (t: string) => { if (t === 'journal_entries') throw new Error('down'); return from(t); } };
    const trail = await trailOf({ get: (k: string) => ({ supabase: sb, houzsUser: BEN } as Row)[k] }, 'JOURNAL_ENTRY', CO, 'je-9');
    await trail.keep('POST');
    expect(w.history()).toEqual([{ who: 'Ben', did: 'POST', no: null, note: 'What changed could not be read', changed: {} }]);
  });
});

describe('when the history cannot be written', () => {
  const inBooks = async (w: ReturnType<typeof world>) => {
    const ids = { draft: await bill(w), posted: await bill(w, { ...BILL, supplierInvoiceRef: 'K-89' }), jeDraft: await journal(w), jePosted: await journal(w, { ...JOURNAL, sourceDocNo: 'M-2' }) };
    await w.send(AINA, 'POST', `/ap-invoices/${ids.posted}/post`);
    await w.send(AINA, 'POST', `/journal-entries/${ids.jePosted}/post`);
    return ids;
  };
  type Ids = Awaited<ReturnType<typeof inBooks>>;
  test.each<[string, (i: Ids) => [string, string, Row?]]>([
    ['an AP invoice entered', () => ['POST', '/ap-invoices', { ...BILL, supplierInvoiceRef: 'K-90' }]],
    ['a draft bill changed', (i) => ['PATCH', `/ap-invoices/${i.draft}`, { notes: 'x' }]],
    ['a posted bill changed', (i) => ['PATCH', `/ap-invoices/${i.posted}`, { notes: 'x' }]],
    ['a bill posted', (i) => ['POST', `/ap-invoices/${i.draft}/post`]],
    ['a bill cancelled', (i) => ['POST', `/ap-invoices/${i.posted}/cancel`]],
    ['a journal entered', () => ['POST', '/journal-entries', { ...JOURNAL, sourceDocNo: 'M-3' }]],
    ['a draft journal changed', (i) => ['PUT', `/journal-entries/${i.jeDraft}`, { ...JOURNAL, narration: 'x' }]],
    ['a posted journal changed', (i) => ['PUT', `/journal-entries/${i.jePosted}`, { ...JOURNAL, narration: 'x' }]],
    ['a journal posted', (i) => ['POST', `/journal-entries/${i.jeDraft}/post`]],
    ['a journal reversed', (i) => ['POST', `/journal-entries/${i.jePosted}/reverse`]],
    ['a draft journal thrown away', (i) => ['DELETE', `/journal-entries/${i.jeDraft}`]],
  ])('%s: refused, and nothing is changed', async (_what, call) => {
    const w = world();
    const [method, path, body] = call(await inBooks(w));
    const before = w.books();
    w.close();
    const res = await w.send(BEN, method, path, body);
    expect([res.status, res.body.error]).toEqual([409, AUDIT_UNAVAILABLE_ERROR]);
    expect(w.books()).toBe(before);
    expect(w.history().filter((r) => r.who === 'Ben')).toEqual([]);
  });
});
