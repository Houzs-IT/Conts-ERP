/* PUT /journal-entries/:id — a manual journal edited in one step (owner
   2026-09-15 on a POSTED manual journal: 我无法 edit). Pinned:
     · a posted entry: the corrected entry is posted under a new number, the
       old one is reversed by a contra dated the OLD entry's own day whose
       narration names the successor, and the response carries all three;
     · a bad edit (unbalanced, a control account) reverses NOTHING — the
       refusal comes before any write;
     · a draft is rewritten in place — same number, no contra;
     · a document's entry and a reversed entry are refused by name; a caller
       without the GL key gets 403; another company's entry reads as absent. */

import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { journalEntryEdit } from '../src/scm/routes/accounting-journal-edit';

const GL_PERM = 'scm.payment_voucher.post';
const CO = 2;

const CHART: Row[] = [
  { account_code: '900-S100', account_name: 'GROSS SALARY', account_type: 'EXPENSE', parent_code: null, is_active: true, company_id: CO },
  { account_code: '900-S500', account_name: 'STAFF ALLOWANCE', account_type: 'EXPENSE', parent_code: null, is_active: true, company_id: CO },
  { account_code: '410-0010', account_name: 'SALARY PAYABLE', account_type: 'LIABILITY', parent_code: null, is_active: true, company_id: CO },
  { account_code: '300-0000', account_name: 'ACCOUNTS RECEIVABLE', account_type: 'ASSET', parent_code: null, is_active: true, company_id: CO },
];

const posted = (): Row[] => [
  { id: 'je-163', je_no: '2990-JE-2606-0163', entry_date: '2026-06-30', source_type: 'MANUAL', source_doc_no: null, narration: "Salary - Jun'26",
    total_debit_sen: 1920698, total_credit_sen: 1920698, posted: true, reversed: false, reversed_by_je: null, company_id: CO },
];
const postedLines = (): Row[] => [
  { id: 'l1', journal_entry_id: 'je-163', line_no: 1, account_code: '900-S100', debit_sen: 1920698, credit_sen: 0, party_type: null, party_code: null, party_name: null, notes: "Gross Salary - Jun'26", company_id: CO },
  { id: 'l2', journal_entry_id: 'je-163', line_no: 2, account_code: '410-0010', debit_sen: 0, credit_sen: 1920698, party_type: null, party_code: null, party_name: null, notes: "Net Salary - Jun'26", company_id: CO },
];

const world = (over: { jes?: Row[]; lines?: Row[]; perms?: string[]; companyId?: number | undefined } = {}) => {
  const sb = fakeSb({
    accounts: CHART,
    journal_entries: over.jes ?? posted(),
    journal_entry_lines: over.lines ?? postedLines(),
    acc_account_roles: [{ company_id: CO, role: 'AR', account_code: '300-0000' }],
  });
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, ('companyId' in over ? over.companyId : CO) as never);
    c.set('houzsUser' as never, { permissions_set: over.perms ?? [GL_PERM] } as never);
    await next();
  });
  app.put('/journal-entries/:id', journalEntryEdit as never);
  return { app, sb };
};

const put = (app: Hono, id: string, body: unknown) =>
  app.request(`/journal-entries/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const corrected = {
  entryDate: '2026-06-30',
  narration: "Salary - Jun'26 (corrected)",
  lines: [
    { accountCode: '900-S100', debitSen: 1900000, creditSen: 0, notes: 'Gross' },
    { accountCode: '900-S500', debitSen: 20698, creditSen: 0, notes: 'Allowance' },
    { accountCode: '410-0010', debitSen: 0, creditSen: 1920698, notes: 'Net' },
  ],
};

describe('a posted manual journal edited', () => {
  test('the corrected entry is posted under a new number, the old one reversed on its own day, the contra naming the successor', async () => {
    const { app, sb } = world();
    const res = await put(app, 'je-163', corrected);
    expect(res.status).toBe(200);
    const out = await res.json() as { journalEntry: Row; lineCount: number; replaced: { originalJeNo: string; originalJeId: string; contraJeNo: string } };
    expect(out.lineCount).toBe(3);
    expect(out.replaced.originalJeNo).toBe('2990-JE-2606-0163');
    expect(out.replaced.originalJeId).toBe('je-163');

    const jes = sb.tables.journal_entries as Row[];
    expect(jes).toHaveLength(3);
    const old = jes.find((r) => r.id === 'je-163')!;
    expect(old.reversed).toBe(true);
    const contra = jes.find((r) => r.source_type === 'MANUAL_REVERSAL')!;
    expect(contra.entry_date).toBe('2026-06-30');
    expect(contra.reversed_by_je).toBe('je-163');
    expect(contra.posted).toBe(true);
    expect(old.reversed_by_je).toBe(contra.id);
    const fresh = jes.find((r) => r.source_type === 'MANUAL' && r.id !== 'je-163')!;
    expect(fresh.posted).toBe(true);
    expect(fresh.narration).toBe("Salary - Jun'26 (corrected)");
    expect(fresh.entry_date).toBe('2026-06-30');
    expect(String(fresh.je_no)).not.toBe('2990-JE-2606-0163');
    expect(out.journalEntry.je_no).toBe(fresh.je_no);
    expect(out.replaced.contraJeNo).toBe(contra.je_no);
    expect(String(contra.narration)).toBe(`Reversal of 2990-JE-2606-0163 — edited, replaced by ${fresh.je_no}`);

    const lines = sb.tables.journal_entry_lines as Row[];
    const freshLines = lines.filter((l) => l.journal_entry_id === fresh.id);
    expect(freshLines.map((l) => [l.account_code, l.debit_sen, l.credit_sen, l.notes])).toEqual([
      ['900-S100', 1900000, 0, 'Gross'], ['900-S500', 20698, 0, 'Allowance'], ['410-0010', 0, 1920698, 'Net'],
    ]);
    const contraLines = lines.filter((l) => l.journal_entry_id === contra.id);
    expect(contraLines.map((l) => [l.account_code, l.debit_sen, l.credit_sen])).toEqual([['900-S100', 0, 1920698], ['410-0010', 1920698, 0]]);
    /* The old entry's own lines are untouched — history stays readable. */
    expect(lines.filter((l) => l.journal_entry_id === 'je-163')).toHaveLength(2);
  });

  test('a blank date keeps the entry on its own day; a new date moves the corrected entry, never the contra', async () => {
    const { app, sb } = world();
    const res = await put(app, 'je-163', { ...corrected, entryDate: '2026-07-02' });
    expect(res.status).toBe(200);
    const jes = sb.tables.journal_entries as Row[];
    expect(jes.find((r) => r.source_type === 'MANUAL_REVERSAL')!.entry_date).toBe('2026-06-30');
    const fresh = jes.find((r) => r.source_type === 'MANUAL' && r.id !== 'je-163')!;
    expect(fresh.entry_date).toBe('2026-07-02');
    expect(String(fresh.je_no)).toContain('2607');
  });

  test('a bad edit reverses nothing: unbalanced, a control account, one line', async () => {
    const { app, sb } = world();
    const unbalanced = await put(app, 'je-163', { ...corrected, lines: [corrected.lines[0], corrected.lines[2]] });
    expect(unbalanced.status).toBe(400);
    expect((await unbalanced.json()).error).toBe('unbalanced');
    const control = await put(app, 'je-163', { ...corrected, lines: [
      { accountCode: '300-0000', debitSen: 1920698, creditSen: 0 }, { accountCode: '410-0010', debitSen: 0, creditSen: 1920698 },
    ] });
    expect(control.status).toBe(400);
    expect((await control.json()).error).toBe('control_account_manual');
    const one = await put(app, 'je-163', { ...corrected, lines: [corrected.lines[2]] });
    expect(one.status).toBe(400);
    expect((await one.json()).error).toBe('min_2_lines');
    const jes = sb.tables.journal_entries as Row[];
    expect(jes).toHaveLength(1);
    expect(jes[0]!.reversed).toBe(false);
    expect(sb.tables.journal_entry_lines).toHaveLength(2);
  });
});

describe('what an edit refuses, and a draft', () => {
  test('a draft is rewritten in place — same number, no contra', async () => {
    const { app, sb } = world({ jes: [{ ...posted()[0]!, posted: false }] });
    const res = await put(app, 'je-163', corrected);
    expect(res.status).toBe(200);
    const out = await res.json() as { journalEntry: Row; replaced: null };
    expect(out.replaced).toBeNull();
    expect(out.journalEntry.je_no).toBe('2990-JE-2606-0163');
    const jes = sb.tables.journal_entries as Row[];
    expect(jes).toHaveLength(1);
    expect(jes[0]).toMatchObject({ posted: false, reversed: false, narration: "Salary - Jun'26 (corrected)", total_debit_sen: 1920698 });
    const lines = sb.tables.journal_entry_lines as Row[];
    expect(lines.map((l) => [l.journal_entry_id, l.line_no, l.account_code, l.debit_sen, l.credit_sen])).toEqual([
      ['je-163', 1, '900-S100', 1900000, 0], ['je-163', 2, '900-S500', 20698, 0], ['je-163', 3, '410-0010', 0, 1920698],
    ]);
  });

  test("a document's entry, a reversed entry, another company's entry, and a caller without the key", async () => {
    const doc = world({ jes: [{ ...posted()[0]!, source_type: 'SOPAY', source_doc_no: 'pay-1' }] });
    const r1 = await put(doc.app, 'je-163', corrected);
    expect(r1.status).toBe(409);
    expect((await r1.json()).error).toBe('not_manual');

    const rev = world({ jes: [{ ...posted()[0]!, reversed: true }] });
    const r2 = await put(rev.app, 'je-163', corrected);
    expect(r2.status).toBe(409);
    expect((await r2.json()).error).toBe('already_reversed');

    const other = world({ jes: [{ ...posted()[0]!, company_id: 1 }] });
    const r3 = await put(other.app, 'je-163', corrected);
    expect(r3.status).toBe(404);
    expect((await r3.json()).error).toBe('not_found_in_company');

    const noKey = world({ perms: [] });
    const r4 = await put(noKey.app, 'je-163', corrected);
    expect(r4.status).toBe(403);
    expect(noKey.sb.tables.journal_entries).toHaveLength(1);
  });
});

describe('the ledger start date (Conts)', () => {
  const START = '2026-07-01';
  const REFUSAL = { error: `This date is before the books start on ${START}.` };
  const started = () => {
    const w = world();
    w.sb.tables.acc_company_settings = [{ company_id: CO, ledger_start_date: START, fiscal_year_end_month: 8 }];
    return w;
  };

  /* The review's double-post: a pre-start entry moved onto the start would be
     re-posted while the old one could not be reversed. */
  test('a posted pre-start entry cannot be edited onto a date after the start: refused, nothing written', async () => {
    const { app, sb } = started();
    const res = await put(app, 'je-163', { ...corrected, entryDate: '2026-07-05' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(REFUSAL);
    expect(sb.tables.journal_entries).toHaveLength(1);
    expect((sb.tables.journal_entries as Row[])[0].reversed).toBe(false);
  });

  test('a posted entry after the start cannot be moved before it', async () => {
    const { app, sb } = started();
    (sb.tables.journal_entries as Row[])[0].entry_date = '2026-07-10';
    const res = await put(app, 'je-163', { ...corrected, entryDate: '2026-06-30' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(REFUSAL);
    expect(sb.tables.journal_entries).toHaveLength(1);
  });
});

/* The department on each manual journal line (Conts, finance phase 1, spec 3.5). */
describe('departments on an edited manual journal', () => {
  const withDepartments = {
    ...corrected,
    lines: [
      { accountCode: '900-S100', debitSen: 1900000, creditSen: 0, notes: 'Gross', department: 'rental' },
      { accountCode: '900-S500', debitSen: 20698, creditSen: 0, notes: 'Allowance', department: 'shared' },
      { accountCode: '410-0010', debitSen: 0, creditSen: 1920698, notes: 'Net', department: 'shared' },
    ],
  };

  test('a draft rewritten in place keeps each line\'s department', async () => {
    const { app, sb } = world({ jes: [{ ...posted()[0]!, posted: false }] });
    expect((await put(app, 'je-163', withDepartments)).status).toBe(200);
    expect((sb.tables.journal_entry_lines as Row[]).map((l) => l.department)).toEqual(['rental', 'shared', 'shared']);
  });

  test('a posted entry: the corrected entry carries the new departments, the contra the old ones', async () => {
    const { app, sb } = world({ lines: postedLines().map((l) => ({ ...l, department: 'supply' })) });
    const res = await put(app, 'je-163', withDepartments);
    expect(res.status).toBe(200);
    const jes = sb.tables.journal_entries as Row[];
    const contra = jes.find((j) => j.reversed_by_je === 'je-163')!;
    const successor = jes.find((j) => j.id !== 'je-163' && j.id !== contra.id)!;
    const deps = (id: string) => (sb.tables.journal_entry_lines as Row[]).filter((l) => l.journal_entry_id === id).map((l) => l.department);
    expect(deps(contra.id)).toEqual(['supply', 'supply']);
    expect(deps(successor.id)).toEqual(['rental', 'shared', 'shared']);
  });

  test('an unknown department is refused and nothing is written', async () => {
    const { app, sb } = world();
    const bad = { ...corrected, lines: corrected.lines.map((l) => ({ ...l, department: 'hq' })) };
    expect((await put(app, 'je-163', bad)).status).toBe(400);
    expect(sb.tables.journal_entries).toHaveLength(1);
  });
});

describe('departments on a new manual journal', () => {
  test('each line keeps its department; an unknown one is a 400 and nothing is written', async () => {
    const { journalEntryCreateHandler } = await import('../src/scm/routes/accounting');
    const { app, sb } = world({ jes: [], lines: [] });
    app.post('/journal-entries', journalEntryCreateHandler as never);
    const send = (body: unknown) => app.request('/journal-entries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const bad = await send({ ...corrected, lines: corrected.lines.map((l) => ({ ...l, department: 'hq' })) });
    expect(bad.status).toBe(400);
    expect(sb.tables.journal_entries).toHaveLength(0);
    const ok = await send({ ...corrected, lines: corrected.lines.map((l, i) => ({ ...l, department: i === 0 ? 'rental' : 'shared' })) });
    expect(ok.status, await ok.clone().text()).toBe(201);
    expect((sb.tables.journal_entry_lines as Row[]).map((l) => l.department)).toEqual(['rental', 'shared', 'shared']);
  }, 60_000);
});

/* A journal line can name its project or unit (chew 2 Nov 2026; plan 2026-11-02-renovation-close-out Task 1): the
   part of a building deposit kept by the building moves to the project's cost on the same project. */
describe('a manual journal line names its project or unit', () => {
  const tagged = (jes?: Row[]) => {
    const w = world({ jes });
    Object.assign(w.sb.tables, {
      projects: [{ id: 7, company_id: CO, name: 'SKYLINE D-25-13' }],
      conts_units: [{ id: 'u-a31', building: 'ASTER HILL', unit_number: 'A-3-1' }],
    });
    return w;
  };
  const kept = {
    entryDate: '2026-06-30', narration: 'Deposit kept by the building',
    lines: [
      { accountCode: '900-S100', debitSen: 20000, creditSen: 0, department: 'supply', projectId: 7 },
      { accountCode: '410-0010', debitSen: 0, creditSen: 20000, department: 'supply', projectId: 7 },
    ],
  };

  test('a posted entry edited: the corrected lines carry the project', async () => {
    const { app, sb } = tagged();
    expect((await put(app, 'je-163', kept)).status).toBe(200);
    const fresh = (sb.tables.journal_entries as Row[]).find((j) => j.posted && !j.reversed && j.id !== 'je-163' && !String(j.narration ?? '').startsWith('Reversal'))!;
    expect((sb.tables.journal_entry_lines as Row[]).filter((l) => l.journal_entry_id === fresh.id).map((l) => l.project_id)).toEqual([7, 7]);
  });

  test('a draft rewritten in place keeps the project', async () => {
    const { app, sb } = tagged([{ ...posted()[0], posted: false }]);
    expect((await put(app, 'je-163', kept)).status).toBe(200);
    expect((sb.tables.journal_entry_lines as Row[]).filter((l) => l.journal_entry_id === 'je-163').map((l) => l.project_id)).toEqual([7, 7]);
  });

  test('a unit on a line that is not Rental, or a project not ours, is refused before anything moves', async () => {
    const { app, sb } = tagged();
    const r = await put(app, 'je-163', { ...kept, lines: [{ ...kept.lines[0], unitId: 'u-a31' }, kept.lines[1]] });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: 'unit_not_rental' });
    expect(await (await put(app, 'je-163', { ...kept, lines: [{ ...kept.lines[0], projectId: 99 }, kept.lines[1]] })).json()).toMatchObject({ error: 'project_unknown' });
    expect((sb.tables.journal_entries as Row[])).toHaveLength(1);
  });
});

/* Each line's sub-department (SOP 1.1; chew 4 Nov 2026), on a new and on an edited manual journal. */
describe('sub-departments on a manual journal', () => {
  const subs = () => [
      { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
      { id: 's-mnt', company_id: CO, department: 'rental', name: 'Maintenance', fixed_key: null, staff_department_id: null, active: true, sort: 20 },
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-co', company_id: CO, department: 'shared', name: 'Company', fixed_key: 'company', staff_department_id: null, active: true, sort: 10 },
    ];
  test('a new journal: each named one sets its line; an unknown one is a 400 and nothing is written', async () => {
    const { journalEntryCreateHandler } = await import('../src/scm/routes/accounting');
    const { app, sb } = world({ jes: [], lines: [] });
    Object.assign(sb.tables, { acc_sub_departments: subs() });
    app.post('/journal-entries', journalEntryCreateHandler as never);
    const send = (body: unknown) => app.request('/journal-entries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await send({ ...corrected, lines: corrected.lines.map((l) => ({ ...l, subDepartmentId: 'nope' })) })).status).toBe(400);
    expect(sb.tables.journal_entries).toHaveLength(0);
    const ok = await send({ ...corrected, lines: corrected.lines.map((l, i) => ({ ...l, department: 'supply', subDepartmentId: i === 0 ? 's-mnt' : null })) });
    expect(ok.status, await ok.clone().text()).toBe(201);
    expect((sb.tables.journal_entry_lines as Row[]).map((l) => [l.department, l.sub_department_id ?? null])).toEqual([['rental', 's-mnt'], ['supply', null], ['supply', null]]);
  });

  test('a draft rewritten in place keeps each line\'s sub-department', async () => {
    const { app, sb } = world({ jes: [{ ...posted()[0]!, posted: false }] });
    Object.assign(sb.tables, { acc_sub_departments: subs() });
    const res = await put(app, 'je-163', { ...corrected, lines: corrected.lines.map((l, i) => ({ ...l, subDepartmentId: i === 0 ? 's-co' : undefined })) });
    expect(res.status, await res.clone().text()).toBe(200);
    expect((sb.tables.journal_entry_lines as Row[]).map((l) => l.sub_department_id ?? null)).toEqual(['s-co', null, null]);
  });
});

/* Final review: a manual journal line's project must fit its sub-department (SOP 1.1). */
describe('a project on a manual journal line fits its sub-department', () => {
  test('a Company line naming a project is refused and nothing is written', async () => {
    const { journalEntryCreateHandler } = await import('../src/scm/routes/accounting');
    const { app, sb } = world({ jes: [], lines: [] });
    Object.assign(sb.tables, { acc_sub_departments: [
      { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
      { id: 's-mnt', company_id: CO, department: 'rental', name: 'Maintenance', fixed_key: null, staff_department_id: null, active: true, sort: 20 },
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-tc', company_id: CO, department: 'supply', name: 'In-house Reno (The Conts)', fixed_key: 'theconts', staff_department_id: null, active: true, sort: 20 },
      { id: 's-co', company_id: CO, department: 'shared', name: 'Company', fixed_key: 'company', staff_department_id: null, active: true, sort: 10 },
    ], projects: [{ id: 7, company_id: CO, name: 'SKYLINE', funding: 'customer', internal_department: null, finance_kind: 'RENOVATION', brand: null }] });
    app.post('/journal-entries', journalEntryCreateHandler as never);
    const res = await app.request('/journal-entries', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...corrected, lines: corrected.lines.map((l, i) => ({ ...l, subDepartmentId: i === 0 ? 's-co' : null, projectId: i === 0 ? 7 : null })) }) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe('Line 1: A Company line names no project.');
    expect(sb.tables.journal_entries).toHaveLength(0);
  });
});
