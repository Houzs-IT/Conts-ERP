// The Bank statements Upload drawer's render contract (the redesign, batch 3).
// What a statement MEANS is pinned on the server; what is proved here is that
// the drawer sends what it was given and says what came back:
//
//   • the Year and month box says what it does and what it does not do
//     (docs/bugs/0794, and the whole-month meaning for a dated file);
//   • a PDF goes up as the text pdf.js read off it, marked PDF; a CSV as its
//     text, marked CSV (docs/bugs/0869);
//   • the result is said as the design's piles, and Done hands the page the
//     account and the month the file starts in.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({ upload: vi.fn(), noAccounts: false, bank: 'MBB' }));

vi.mock('../../vendor/scm/lib/pdf-text', () => ({
  PDF_TEXT_KIND: 'houzs-pdf-text/1',
  extractPdfText: vi.fn(async () => ({ kind: 'houzs-pdf-text/1', pages: [{ lines: [{ y: 693, cells: [{ x: 449, t: '31/08/26' }] }] }] })),
}));

vi.mock('./bank-queries', async (importOriginal) => ({
  leftForYou: (await importOriginal<typeof import('./bank-queries')>()).leftForYou,
  useBankSetup: () => ({
    data: {
      accounts: state.noAccounts ? [] : [{ account_code: '310-0010', bank_code: state.bank, bank_name: state.bank === 'HLB' ? 'Hong Leong' : 'Maybank', account_name: 'MAYBANK CA', account_no: '0000564418610346', statement_format: 'CSV', is_active: true, ready: true }],
      recognises: ['MBB', 'PBB', 'AEON', 'HLB'],
    },
    isLoading: false,
  }),
  useUploadBankStatement: () => ({ mutate: state.upload, isPending: false }),
}));

import { BankUploadDrawer } from './BankUpload';

const pick = async (file: File, account: string | null = null) => {
  render(<BankUploadDrawer account={account} onClose={vi.fn()} />);
  if (!account) fireEvent.change(screen.getByLabelText('Bank account'), { target: { value: '310-0010' } });
  const input = screen.getByLabelText('Bank statement file') as HTMLInputElement;
  expect(input.accept).toContain('.pdf');
  fireEvent.change(input, { target: { files: [file] } });
  const go = () => screen.getByRole('button', { name: /Upload & match/ }) as HTMLButtonElement;
  await waitFor(() => expect(go().disabled).toBe(false));
  fireEvent.click(go());
  expect(state.upload).toHaveBeenCalledTimes(1);
  return state.upload.mock.calls[0]![0] as { fileName: string; format: string; content: string; accountCode: string };
};

describe('Hong Leong\'s two statements', () => {
  test('are chosen on its account, and the choice goes up with the file', async () => {
    state.upload.mockReset();
    state.bank = 'HLB';
    try {
      render(<BankUploadDrawer account="310-0010" onClose={vi.fn()} />);
      expect(screen.getByRole('radio', { name: /Transaction statement/ }).getAttribute('aria-checked')).toBe('true');
      fireEvent.click(screen.getByRole('radio', { name: /Monthly statement/ }));
      expect(screen.queryByText(/One source per month/)).toBeNull();
      fireEvent.change(screen.getByLabelText('Bank statement file'), { target: { files: [new File(['Date'], '1216333640.csv', { type: 'text/csv' })] } });
      const go = screen.getByRole('button', { name: /Upload & match/ }) as HTMLButtonElement;
      await waitFor(() => { expect(go.disabled).toBe(false); });
      fireEvent.click(go);
      expect(state.upload.mock.calls[0]![0]).toMatchObject({ statementKind: 'MONTHLY', fileName: '1216333640.csv', format: 'CSV' });
    } finally { state.bank = 'MBB'; }
  });

  test('are not asked of another bank', async () => {
    state.upload.mockReset();
    const sent = await pick(new File(['a'], 'x.csv', { type: 'text/csv' }));
    expect(screen.queryByRole('radiogroup', { name: 'Which statement' })).toBeNull();
    expect(sent).not.toHaveProperty('statementKind');
  });
});

describe('the year-and-month box', () => {
  /* docs/bugs/0794: the month box is ALSO how a file with no transactions is filed. */
  test('says it also files a statement that carries no transactions, and that a dated file it names covers the whole month', () => {
    render(<BankUploadDrawer account="310-0010" onClose={vi.fn()} />);
    expect(screen.getByLabelText('Statement month')).toBeTruthy();
    expect(screen.getByText(/no transactions at all/)).toBeTruthy();
    expect(screen.getByText(/covers that whole month/)).toBeTruthy();
  });

  test('names which acquirers can be recognised at all, and the account it is for', () => {
    render(<BankUploadDrawer account="310-0010" onClose={vi.fn()} />);
    expect(screen.getByText(/Card money is recognised for MBB, PBB, AEON, HLB/)).toBeTruthy();
    expect(screen.getByText('Upload Maybank statement')).toBeTruthy();
    expect(screen.getByText('Maybank · 310-0010 · 0000564418610346')).toBeTruthy();
  });
});

/* The bank's monthly statement PDF (owner 2026-09-14: 也支持 csv，也支持 pdf). */
describe('uploading', () => {
  test('a picked .pdf is sent as its extracted text, marked PDF', async () => {
    state.upload.mockReset();
    const sent = await pick(new File(['%PDF-1.4'], 'MBBcurrent_564418759397_2026-08-31.pdf', { type: 'application/pdf' }));
    expect(sent).toMatchObject({ accountCode: '310-0010', fileName: 'MBBcurrent_564418759397_2026-08-31.pdf', format: 'PDF' });
    expect(JSON.parse(sent.content)).toMatchObject({ kind: 'houzs-pdf-text/1', pages: [{ lines: [{ y: 693 }] }] });
  });

  test('a picked .csv is sent as its text, marked CSV, as it always was', async () => {
    state.upload.mockReset();
    const sent = await pick(new File(['EFFECT DATE|AMOUNT\n20260605|100'], 'aug.csv', { type: 'text/csv' }), '310-0010');
    expect(sent).toMatchObject({ fileName: 'aug.csv', format: 'CSV', content: 'EFFECT DATE|AMOUNT\n20260605|100' });
  });

  test('the result is said as piles, and Done hands the page the account and the month', async () => {
    state.upload.mockReset().mockImplementation((_body: unknown, opts: { onSuccess: (r: unknown) => void }) => opts.onSuccess({
      ok: true, statementId: 77, lines: 41, joinedPairs: 0, skippedLines: 0, alreadyRecorded: 2, autoMatched: 34, contraPairs: 0,
      periodFrom: '2026-10-22', periodTo: '2026-10-28', inSen: 5881800, outSen: 120000, openingBalanceSen: null, closingBalanceSen: 5881800, kinds: {},
    }));
    const onClose = vi.fn();
    render(<BankUploadDrawer account="310-0010" onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Bank statement file'), { target: { files: [new File(['x'], 'mbb-1028.csv', { type: 'text/csv' })] } });
    const go = screen.getByRole('button', { name: /Upload & match/ }) as HTMLButtonElement;
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    expect(await screen.findByText('41 movements · 22/10/2026 → 28/10/2026 · RM 58,818.00 in · RM 1,200.00 out')).toBeTruthy();
    expect(screen.getByText('matched automatically')).toBeTruthy();
    expect(screen.getByText('Added to To do as “Decide 5 Maybank lines”')).toBeTruthy();
    expect(screen.getByText('already recorded')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledWith({ accountCode: '310-0010', statementId: 77, month: '2026-10' });
  });

  test('what the matching left for a person is said with the rest', async () => {
    const short = 'PV-TEST-1 pays 3 units and the bank shows 1 of them, so it is not matched yet.';
    state.upload.mockReset().mockImplementation((_body: unknown, opts: { onSuccess: (r: unknown) => void }) => opts.onSuccess({
      ok: true, statementId: 77, lines: 2, joinedPairs: 0, skippedLines: 0, alreadyRecorded: 0, autoMatched: 0, contraPairs: 0, ownersLeft: [short],
      periodFrom: '2026-10-22', periodTo: '2026-10-28', inSen: 0, outSen: 120000, openingBalanceSen: null, closingBalanceSen: null, kinds: {},
    }));
    render(<BankUploadDrawer account="310-0010" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Bank statement file'), { target: { files: [new File(['x'], 'mbb-1028.csv', { type: 'text/csv' })] } });
    const go = screen.getByRole('button', { name: /Upload & match/ }) as HTMLButtonElement;
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    expect(await screen.findByText(new RegExp('PV-TEST-1 pays 3 units'))).toBeTruthy();
  });

  test('a refusal is the server\'s own sentence, and nothing is said as read', async () => {
    state.upload.mockReset().mockImplementation((_body: unknown, opts: { onError: (e: unknown) => void }) => opts.onError(new Error('This file has no EFFECT DATE column — it is not a Maybank statement.')));
    render(<BankUploadDrawer account="310-0010" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Bank statement file'), { target: { files: [new File(['x'], 'wrong.csv', { type: 'text/csv' })] } });
    const go = screen.getByRole('button', { name: /Upload & match/ }) as HTMLButtonElement;
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    expect(await screen.findByText(/it is not a Maybank statement/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
});

/* Walk W6-5 (owner, 26 Dec 2026): the drawer sent finance to "Recon setup", a name no menu had, with no way there. */
describe('with no bank account set up', () => {
  test('says where one is added and opens that page', () => {
    state.noAccounts = true;
    try {
      render(<MemoryRouter><BankUploadDrawer account={null} onClose={vi.fn()} /></MemoryRouter>);
      expect(screen.getByText(/Add one on Bank and voucher numbering, under Bank statements/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Set one up' }).getAttribute('href')).toBe('/scm/settlement-setup');
      expect(screen.queryByText(/Recon setup/)).toBeNull();
    } finally {
      state.noAccounts = false;
    }
  });
});
