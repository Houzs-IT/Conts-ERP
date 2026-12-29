/* A journal entry opened, and a manual journal drafted (owner 2026-09-15,
   docs/bugs/0920: manual journal 数字，account name 都没有，然后没有办法 copy … code
   一行，name 一行 … 无法快速打关键字眼找 account). Pinned:
     · every line names its account — the code on one line, the name on the
       next — and the header prints the date once;
     · Copy, on a manual journal, hands the form the lines, the notes and the
       narration (never the date), and Save draft sends them again;
     · the account is typed to, every word matching the code or the name;
     · Edit (owner 2026-09-15: 我无法 edit) opens the form on the entry's own
       date, number and lines — the parties kept — and Save goes to the edit,
       "Save & post" on a posted entry, never to a create;
     · History, on a manual journal, says who entered it (owner, 28 Dec 2026). */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { ConfirmProvider } from '../../vendor/scm/components/ConfirmDialog';
import { describe, expect, test, vi } from 'vitest';
import type { JournalEntry, JournalEntryLine } from '../../vendor/scm/lib/accounting-queries';

const JE: JournalEntry = {
  id: 'je-163', je_no: '2990-JE-2606-0163', entry_date: '2026-06-30', source_type: 'MANUAL', source_doc_no: null,
  narration: "Salary - Jun'26", total_debit_sen: 2428465, total_credit_sen: 2428465, posted: true, posted_at: '2026-07-01T00:00:00Z', reversed: false, created_at: '',
};
const LINES: JournalEntryLine[] = [
  { id: 'l1', journal_entry_id: 'je-163', line_no: 1, account_code: '900-S100', debit_sen: 1920698, credit_sen: 0, party_type: null, party_code: null, party_name: null, notes: "Gross Salary - Jun'26", department: 'supply' },
  { id: 'l2', journal_entry_id: 'je-163', line_no: 2, account_code: '410-0010', debit_sen: 0, credit_sen: 1920698, party_type: null, party_code: null, party_name: null, notes: "Net Salary - Jun'26", department: 'shared' },
];
const ACCOUNTS = [
  { account_code: '900-S100', account_name: 'GROSS SALARY', account_type: 'EXPENSE', parent_code: null, is_active: true, acc_money: false, special_type: null },
  { account_code: '900-S500', account_name: 'STAFF ALLOWANCE', account_type: 'EXPENSE', parent_code: null, is_active: true, acc_money: false, special_type: null },
  { account_code: '410-0010', account_name: 'SALARY PAYABLE', account_type: 'LIABILITY', parent_code: null, is_active: true, acc_money: false, special_type: null },
];
const createMutate = vi.fn();
const postMutate = vi.fn();
const reverseMutate = vi.fn();
const editMutate = vi.fn();
const toastSuccess = vi.fn();
let detail: { journalEntry: JournalEntry; lines: JournalEntryLine[] } = { journalEntry: JE, lines: LINES };

/* The sub-departments a line names (SOP 1.1; chew 4 Nov 2026): one built-in row per department. */
vi.mock('../../conts/subDepartmentQueries', () => ({
  useSubDepartments: () => ({ data: { subDepartments: [
    { id: 's-gen', department: 'rental', name: 'Rental (general)', fixedKey: 'rental_general', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-dc', department: 'supply', name: 'Renovation (Dream Crafter)', fixedKey: 'dreamcrafter', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-co', department: 'shared', name: 'Company', fixedKey: 'company', staffDepartmentId: null, active: true, sort: 10 },
  ] } }),
}));
vi.mock("../../conts/Pickers", () => ({ ProjectPicker: () => null, UnitPicker: () => null }));
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/accounting-queries')>()),
  useAccounts: () => ({ data: { accounts: ACCOUNTS }, isLoading: false }),
  useJournalEntryDetail: () => ({ data: detail, isLoading: false }),
  useCreateJournalEntry: () => ({ mutate: createMutate, isPending: false }),
  usePostJournalEntry: () => ({ mutate: postMutate, isPending: false }),
}));
vi.mock('../../hooks/useToast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useToast')>()),
  useToastOptional: () => ({ success: toastSuccess }),
}));
vi.mock('./accounting-phase1-queries', () => ({
  useReverseJournalEntry: () => ({ mutate: reverseMutate, isPending: false }),
  useEditJournalEntry: () => ({ mutate: editMutate, isPending: false }),
}));
const historyAsked = vi.fn((_type: string, _id: string | null) => undefined);
vi.mock('../../vendor/scm/lib/entity-audit-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/entity-audit-queries')>()),
  useEntityAuditLog: (type: string, id: string | null) => { historyAsked(type, id); return { data: [], isLoading: false, error: null }; },
}));

import { JeDetailCard, NewJournalForm, jeSourceWord, journalSaveProblems, seedFromEntry, editSeedFromEntry, senToRm, type DraftLine, type DraftSeed, type EditSeed } from './JournalEntryCards';

/* Post asks first, so an opened entry lives inside the in-app "are you sure?" as on the page. */
const renderCard = (ui: ReactElement) => render(<ConfirmProvider>{ui}</ConfirmProvider>);

test('where an entry came from, in words: a document, what the books take by themselves, and taken back', () => {
  expect(['PV', 'RNT', 'OWM', 'OWB', 'PV_REVERSAL', 'RNT_REVERSAL', 'SOPAY'].map(jeSourceWord)).toEqual(
    ['Payment voucher', 'Rent in its month', 'Listing management', 'Bill an owner paid for us', 'Payment voucher reversal', 'Rent in its month reversal', 'Sopay']);
});

describe('an entry opened', () => {
  test('every line names its account: the code on one line, the name on the next; the date once', () => {
    renderCard(<JeDetailCard id="je-163" onClose={() => {}} onCopy={() => {}} />);
    const first = screen.getByText('900-S100').closest('td') as HTMLElement;
    expect(within(first).getByText('GROSS SALARY')).toBeTruthy();
    expect(first.querySelector('br')).toBeTruthy();
    const second = screen.getByText('410-0010').closest('td') as HTMLElement;
    expect(within(second).getByText('SALARY PAYABLE')).toBeTruthy();
    expect(screen.getAllByText('30/06/2026')).toHaveLength(1);
    expect(screen.getByText("Salary - Jun'26")).toBeTruthy();
    expect(screen.getByText('Posted')).toBeTruthy();
  });

  test('Copy hands over the lines, the notes and the narration — not the date — and only on a manual journal', () => {
    const onCopy = vi.fn();
    renderCard(<JeDetailCard id="je-163" onClose={() => {}} onCopy={onCopy} />);
    fireEvent.click(screen.getByText('Copy'));
    expect(onCopy).toHaveBeenCalledTimes(1);
    const seed = onCopy.mock.calls[0]![0] as DraftSeed;
    expect(seed).toEqual({
      narration: "Salary - Jun'26",
      lines: [
        { accountCode: '900-S100', debit: '19206.98', credit: '', notes: "Gross Salary - Jun'26", department: 'supply' },
        { accountCode: '410-0010', debit: '', credit: '19206.98', notes: "Net Salary - Jun'26", department: 'shared' },
      ],
    });
    expect(seedFromEntry(JE, LINES)).toEqual(seed);
    expect(senToRm(0)).toBe('');
    expect(senToRm(143_65)).toBe('143.65');
    /* A system entry has no Copy. */
    detail = { journalEntry: { ...JE, id: 'je-9', source_type: 'SOPAY' }, lines: LINES };
    renderCard(<JeDetailCard id="je-9" onClose={() => {}} onCopy={onCopy} />);
    expect(screen.getAllByText('Copy')).toHaveLength(1);
    detail = { journalEntry: JE, lines: LINES };
  });
});

describe("an entry's history", () => {
  test("a manual journal's own; one from before it was kept says when it was entered and that no name was", () => {
    detail = { journalEntry: { ...JE, created_at: '2026-06-30T01:15:00Z' }, lines: LINES };
    renderCard(<JeDetailCard id="je-163" onClose={() => {}} />);
    expect(historyAsked).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('History'));
    expect(historyAsked).toHaveBeenCalledWith('JOURNAL_ENTRY', 'je-163');
    const drawer = screen.getByRole('dialog', { name: 'Journal history' });
    expect(within(drawer).getByText('Entered on 30/06/2026 09:15. Who entered it was not recorded.')).toBeTruthy();
    expect(within(drawer).getByText('Posted on 01/07/2026 08:00. Who posted it was not recorded.')).toBeTruthy();
    detail = { journalEntry: JE, lines: LINES };
  });

  test("a document's entry has none here: its document says who", () => {
    detail = { journalEntry: { ...JE, id: 'je-9', source_type: 'SOPAY' }, lines: LINES };
    renderCard(<JeDetailCard id="je-9" onClose={() => {}} />);
    expect(screen.queryByText('History')).toBeNull();
    detail = { journalEntry: JE, lines: LINES };
  });
});

describe('an entry edited', () => {
  const PARTY_LINES: JournalEntryLine[] = [
    { ...LINES[0]!, party_type: 'STAFF', party_code: 'S-07', party_name: 'Aina' },
    LINES[1]!,
  ];

  test('Edit hands over the entry — id, number, date, posted — and the lines with their parties; not on a system or a reversed entry', () => {
    const onEdit = vi.fn();
    detail = { journalEntry: JE, lines: PARTY_LINES };
    renderCard(<JeDetailCard id="je-163" onClose={() => {}} onEdit={onEdit} />);
    fireEvent.click(screen.getByText('Edit'));
    const seed = onEdit.mock.calls[0]![0] as EditSeed;
    expect(seed).toEqual({
      id: 'je-163', jeNo: '2990-JE-2606-0163', posted: true, entryDate: '2026-06-30', narration: "Salary - Jun'26",
      lines: [
        { accountCode: '900-S100', debit: '19206.98', credit: '', notes: "Gross Salary - Jun'26", partyType: 'STAFF', partyCode: 'S-07', partyName: 'Aina', department: 'supply' },
        { accountCode: '410-0010', debit: '', credit: '19206.98', notes: "Net Salary - Jun'26", partyType: null, partyCode: null, partyName: null, department: 'shared' },
      ],
    });
    expect(editSeedFromEntry(JE, PARTY_LINES)).toEqual(seed);
    /* Copy still drops the party — a new month's salary line names a new person. */
    expect(seedFromEntry(JE, PARTY_LINES).lines[0]).toEqual({ accountCode: '900-S100', debit: '19206.98', credit: '', notes: "Gross Salary - Jun'26", department: 'supply' });

    detail = { journalEntry: { ...JE, id: 'je-9', source_type: 'SOPAY' }, lines: LINES };
    renderCard(<JeDetailCard id="je-9" onClose={() => {}} onEdit={onEdit} />);
    expect(screen.getAllByText('Edit')).toHaveLength(1);
    detail = { journalEntry: { ...JE, id: 'je-8', reversed: true }, lines: LINES };
    renderCard(<JeDetailCard id="je-8" onClose={() => {}} onEdit={onEdit} />);
    expect(screen.getAllByText('Edit')).toHaveLength(1);
    detail = { journalEntry: JE, lines: LINES };
  });

  test('opened for an edit: titled by the number, dated the entry\'s own day, and Save & post sends the id and the lines to the edit, never to a create', () => {
    createMutate.mockClear(); editMutate.mockClear();
    const seed = editSeedFromEntry(JE, PARTY_LINES);
    const onDone = vi.fn();
    render(<NewJournalForm onDone={onDone} initial={seed} editing={seed} />);
    expect(screen.getByText('Edit 2990-JE-2606-0163')).toBeTruthy();
    expect(screen.getByText(/posted — saving reverses it on its own day/)).toBeTruthy();
    expect(screen.queryByText(/copied — check the date/)).toBeNull();
    expect((screen.getByLabelText('Line 1 debit') as HTMLInputElement).value).toBe('19206.98');
    fireEvent.change(screen.getByLabelText('Line 1 debit'), { target: { value: '19000.00' } });
    fireEvent.change(screen.getByLabelText('Line 2 credit'), { target: { value: '19000.00' } });
    expect(screen.getByText('balanced')).toBeTruthy();
    fireEvent.click(screen.getByText('Save & post'));
    expect(createMutate).not.toHaveBeenCalled();
    expect(editMutate).toHaveBeenCalledTimes(1);
    const body = editMutate.mock.calls[0]![0] as { id: string; entryDate: string; narration: string | null; lines: unknown[] };
    expect(body.id).toBe('je-163');
    expect(body.entryDate).toBe('2026-06-30');
    expect(body.narration).toBe("Salary - Jun'26");
    expect(body.lines).toEqual([
      { accountCode: '900-S100', debitSen: 1900000, creditSen: 0, notes: "Gross Salary - Jun'26", department: 'supply', partyType: 'STAFF', partyCode: 'S-07', partyName: 'Aina' },
      { accountCode: '410-0010', debitSen: 0, creditSen: 1900000, notes: "Net Salary - Jun'26", department: 'shared' },
    ]);
    /* The corrected entry is a new one: it is the one handed over to open. */
    (editMutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void }).onSuccess({ journalEntry: { id: 'je-164', je_no: '2990-JE-2606-0164' }, lineCount: 2, replaced: { originalJeNo: JE.je_no, originalJeId: JE.id, contraJeNo: null } });
    expect(onDone.mock.calls).toEqual([['je-164']]);
  });

  test('a draft edited says so and saves as a draft', () => {
    const seed = editSeedFromEntry({ ...JE, posted: false }, LINES);
    render(<NewJournalForm onDone={() => {}} initial={seed} editing={seed} />);
    expect(screen.getByText(/draft — saving rewrites it in place/)).toBeTruthy();
    expect(screen.getByText('Save draft')).toBeTruthy();
    expect(screen.queryByText('Save & post')).toBeNull();
  });
});

describe('a manual journal drafted', () => {
  test('opened from a copy, the form carries the lines and Save draft sends them again', () => {
    createMutate.mockClear();
    render(<NewJournalForm onDone={() => {}} initial={seedFromEntry(JE, LINES)} />);
    expect(screen.getByText(/copied — check the date/)).toBeTruthy();
    expect((screen.getByPlaceholderText('Narration (what is this entry?)') as HTMLInputElement).value).toBe("Salary - Jun'26");
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).value).toBe('900-S100 — GROSS SALARY');
    /* The box fills its column and names the account in full on hover (owner 2026-09-18: the name was clipped). */
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).style.width).toBe('100%');
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).title).toBe('900-S100 — GROSS SALARY');
    expect((screen.getByLabelText('Line 1 debit') as HTMLInputElement).value).toBe('19206.98');
    expect((screen.getByLabelText('Line 2 credit') as HTMLInputElement).value).toBe('19206.98');
    expect((screen.getByLabelText('Line 2 note') as HTMLInputElement).value).toBe("Net Salary - Jun'26");
    expect(screen.getByText('balanced')).toBeTruthy();
    fireEvent.click(screen.getByText('Save draft'));
    expect(createMutate).toHaveBeenCalledTimes(1);
    const body = createMutate.mock.calls[0]![0] as { narration: string | null; lines: Array<{ accountCode: string; debitSen: number; creditSen: number; notes: string | null }> };
    expect(body.narration).toBe("Salary - Jun'26");
    expect(body.lines).toEqual([
      { accountCode: '900-S100', debitSen: 1920698, creditSen: 0, notes: "Gross Salary - Jun'26", department: 'supply' },
      { accountCode: '410-0010', debitSen: 0, creditSen: 1920698, notes: "Net Salary - Jun'26", department: 'shared' },
    ]);
  });

  test('the account is found by typing a word of its code or its name', () => {
    render(<NewJournalForm onDone={() => {}} />);
    const box = screen.getByLabelText('Line 1 account') as HTMLInputElement;
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'allow' } });
    expect(screen.getByRole('option', { name: /900-S500 — STAFF ALLOWANCE/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /GROSS SALARY/ })).toBeNull();
    fireEvent.mouseDown(screen.getByText('900-S500 — STAFF ALLOWANCE'));
    expect(box.value).toBe('900-S500 — STAFF ALLOWANCE');
    fireEvent.change(screen.getByLabelText('Line 2 account'), { target: { value: '410 sal' } });
    expect(screen.getByRole('option', { name: /410-0010 — SALARY PAYABLE/ })).toBeTruthy();
  });
});

/* The department on each line (Conts, finance phase 1, spec 3.5): required on a manual journal, and a line added
   starts with the department of the line above it. */
describe('departments on a manual journal', () => {
  test('a new journal waits for a department on every line; Add line copies the one above; Save sends them', () => {
    createMutate.mockClear();
    render(<NewJournalForm onDone={() => {}} initial={{ narration: 'Rent', lines: [
      { accountCode: '900-S100', debit: '10.00', credit: '', notes: '', department: '' },
      { accountCode: '410-0010', debit: '', credit: '10.00', notes: '', department: '' },
    ] }} />);
    expect((screen.getByText('Save draft') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-gen' } });
    expect((screen.getByText('Save draft') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Line 2 department'), { target: { value: 's-co' } });
    expect((screen.getByText('Save draft') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText('Add line'));
    expect((screen.getByLabelText('Line 3 department') as HTMLSelectElement).value).toBe('s-co');
    fireEvent.click(screen.getByText('Save draft'));
    const body = createMutate.mock.calls[0]![0] as { lines: Array<{ department: string }> };
    expect(body.lines.map((l) => l.department)).toEqual(['rental', 'shared']);
  });
});

/* Experience walk W6-13: a balanced journal whose lines had no department did nothing on "Save draft" — no word why,
   and Department sat off-screen to the right. Save now says why beside itself, and Department comes before the note. */
describe('Save draft says why it cannot be pressed', () => {
  const noDepartment = { narration: 'Rent', lines: [
    { accountCode: '900-S100', debit: '10.00', credit: '', notes: '', department: '' as const },
    { accountCode: '410-0010', debit: '', credit: '10.00', notes: '', department: '' as const },
  ] };

  test('balanced lines with no department: Save is off and the sentence beside it names the lines', () => {
    render(<NewJournalForm onDone={() => {}} initial={noDepartment} />);
    expect(screen.getByText('balanced')).toBeTruthy();
    expect((screen.getByText('Save draft') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('Pick a department on lines 1 and 2.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Can't save — 1 thing to fix/ }));
    expect(screen.getByRole('alert').textContent).toBe('Pick a department on lines 1 and 2.');
    fireEvent.change(screen.getByLabelText('Line 1 department'), { target: { value: 's-gen' } });
    expect(screen.getByRole('alert').textContent).toBe('Pick a department on line 2.');
    fireEvent.change(screen.getByLabelText('Line 2 department'), { target: { value: 's-co' } });
    expect(screen.queryByRole('button', { name: /Can't save/ })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByText('Save draft') as HTMLButtonElement).disabled).toBe(false);
  });

  test('Department is the column after Credit, before the line note', () => {
    render(<NewJournalForm onDone={() => {}} initial={noDepartment} />);
    const heads = screen.getAllByRole('columnheader').map((th) => th.textContent).filter(Boolean);
    expect(heads.slice(0, 5)).toEqual(['Account', 'Debit (RM)', 'Credit (RM)', 'Department', 'Line note']);
  });

  test('each reason in words: no account, no department, two amounts on a line, no amounts, not balanced', () => {
    const line = (o: Partial<DraftLine>): DraftLine => ({ accountCode: '', debit: '', credit: '', notes: '', department: '', ...o });
    expect(journalSaveProblems([line({ debit: '5' }), line({ accountCode: 'A', credit: '5', department: 'shared' })], { dr: 500, cr: 500, bad: false })
      .map((p) => p.message)).toEqual(['Pick an account on line 1.']);
    expect(journalSaveProblems([line({ accountCode: 'A', debit: '5', credit: '5', department: 'shared' })], { dr: 0, cr: 0, bad: true })
      .map((p) => p.message)).toEqual(['An amount is not a number, or a line has both a debit and a credit. Give each line one amount.']);
    expect(journalSaveProblems([line({}), line({})], { dr: 0, cr: 0, bad: false }).map((p) => p.message)).toEqual(['Enter the debit and credit amounts.']);
    expect(journalSaveProblems([line({ accountCode: 'A', debit: '10', department: 'shared' }), line({ accountCode: 'B', credit: '5', department: 'shared' })], { dr: 1000, cr: 500, bad: false })
      .map((p) => p.message)).toEqual(['Debits (RM 10.00) and credits (RM 5.00) must be equal.']);
    expect(journalSaveProblems([line({ accountCode: 'A', debit: '10', department: 'shared' }), line({ accountCode: 'B', credit: '10', department: 'rental' })], { dr: 1000, cr: 1000, bad: false })).toEqual([]);
  });
});

/* Experience walk W6-14: Post wrote to the books on one click, a fresh form read "not balanced" in red at 0 and 0, and
   Save draft closed the form with no word of what it saved. */
describe('Post asks once, and the form says what it saved', () => {
  const draft = { ...JE, id: 'je-170', je_no: '2990-JE-2612-0006', posted: false, posted_at: null };

  test('Post names the entry and its lines, and nothing is posted until Post is pressed in the question', async () => {
    postMutate.mockClear(); toastSuccess.mockClear();
    detail = { journalEntry: draft, lines: LINES };
    renderCard(<JeDetailCard id="je-170" onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText('Post 2990-JE-2612-0006 to the books?')).toBeTruthy();
    expect(screen.getByText('Dr RM 19,206.98 · 900-S100 GROSS SALARY')).toBeTruthy();
    expect(screen.getByText('Cr RM 19,206.98 · 410-0010 SALARY PAYABLE')).toBeTruthy();
    expect(postMutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Post 2990-JE-2612-0006 to the books?')).toBeNull());
    expect(postMutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    const dialog = (await screen.findByText('Post 2990-JE-2612-0006 to the books?')).closest('[role="dialog"]') as HTMLElement;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(postMutate).toHaveBeenCalledTimes(1));
    expect(postMutate.mock.calls[0]![0]).toBe('je-170');
    (postMutate.mock.calls[0]![1] as { onSuccess: () => void }).onSuccess();
    expect(toastSuccess).toHaveBeenCalledWith('2990-JE-2612-0006 posted to the books.');
    detail = { journalEntry: JE, lines: LINES };
  });

  test('a fresh form asks for amounts instead of saying "not balanced"', () => {
    render(<NewJournalForm onDone={() => {}} />);
    expect(screen.getByText('enter amounts')).toBeTruthy();
    expect(screen.queryByText('not balanced')).toBeNull();
  });

  test('Save draft says the number it was saved under, then closes and hands over the entry', () => {
    createMutate.mockClear(); toastSuccess.mockClear();
    const onDone = vi.fn();
    render(<NewJournalForm onDone={onDone} initial={{ narration: 'Rent', lines: [
      { accountCode: '900-S100', debit: '10.00', credit: '', notes: '', department: 'rental' },
      { accountCode: '410-0010', debit: '', credit: '10.00', notes: '', department: 'shared' },
    ] }} />);
    fireEvent.click(screen.getByText('Save draft'));
    (createMutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void }).onSuccess({ journalEntry: { id: 'je-7', je_no: '2990-JE-2612-0007' }, lineCount: 2 });
    expect(toastSuccess).toHaveBeenCalledWith('Draft 2990-JE-2612-0007 saved.');
    expect(onDone.mock.calls).toEqual([['je-7']]);
  });
});
