import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { RpReport } from '../../vendor/scm/lib/rp-report-queries';
import type { LaidNode } from '../../vendor/scm/lib/report-layout';

const line = (key: string, code: string, label: string, cells: Record<string, number>, pct: number, flow: 'in' | 'out' = 'out'): LaidNode =>
  ({ kind: 'account', id: `${flow}:acc:${key}`, label, code, key, flow, amountSen: Object.values(cells).reduce((s, v) => s + v, 0), pct, cells, children: [] });

const report: RpReport = {
  from: '2026-07-01', to: '2026-07-31', byParty: false,
  columns: [{ code: '310-0010', name: 'CASH AT BANK - MAYBANK' }, { code: '320-0000', name: 'CASH IN HAND' }],
  opening: { '310-0010': -10000, '320-0000': 0 },
  receipts: [
    { key: '300-0000', code: '300-0000', name: 'ACCOUNT RECEIVEABLE', cells: { '310-0010': 50000 }, totalSen: 50000 },
    { key: 'XFER:310-0010', code: '310-0010', name: 'Transfer from 310-0010 · CASH AT BANK - MAYBANK', cells: { '320-0000': 20000 }, totalSen: 20000 },
  ],
  payments: [
    { key: '601-0003', code: '601-0003', name: 'PURCHASE OF SOFA', cells: { '310-0010': 40000 }, totalSen: 40000 },
    { key: 'ADV', code: null, name: 'Supplier advances (预付)', cells: { '310-0010': 30000 }, totalSen: 30000 },
    { key: '910-0000', code: '910-0000', name: 'UTILITIES', cells: { '320-0000': 6000 }, totalSen: 6000 },
  ],
  totals: {
    receipts: { '310-0010': 50000, '320-0000': 20000 }, payments: { '310-0010': 70000, '320-0000': 6000 },
    closing: { '310-0010': -30000, '320-0000': 14000 }, openingTotalSen: -10000, receiptsTotalSen: 70000, paymentsTotalSen: 76000, closingTotalSen: -16000,
  },
  card: { takingsSen: 12345, transitSen: 67890, codes: ['326-0000', '326-0010'] },
  entries: [
    { jeNo: 'JE-1', entryDate: '2026-07-05', sourceType: 'SOPAY', sourceDocNo: 'pay-1', narration: null, party: 'Ah Meng', side: 'R', rowKey: '300-0000', column: '310-0010', sen: 50000 },
    { jeNo: 'JE-3', entryDate: '2026-07-15', sourceType: 'PV', sourceDocNo: 'PV-3', narration: null, party: 'FOSHAN CHAIRS', side: 'P', rowKey: '601-0003', column: '310-0010', sen: 40000 },
    { jeNo: 'JE-3', entryDate: '2026-07-15', sourceType: 'PV', sourceDocNo: 'PV-3', narration: null, party: 'FOSHAN CHAIRS', side: 'P', rowKey: 'ADV', column: '310-0010', sen: 30000 },
  ],
  layout: {
    stored: true, inSen: 70000, outSen: 76000,
    tree: [
      { kind: 'category', id: 'side:in', label: 'RECEIPTS', flow: 'in', totalLabel: 'Total receipts', amountSen: 70000, pct: 100, cells: { '310-0010': 50000, '320-0000': 20000 }, children: [
        { kind: 'category', id: 'in:sec:CURRENT ASSETS', label: 'CURRENT ASSETS', amountSen: 70000, pct: 100, cells: { '310-0010': 50000, '320-0000': 20000 }, children: [
          line('300-0000', '300-0000', '300-0000 · ACCOUNT RECEIVEABLE', { '310-0010': 50000 }, 71.4, 'in'),
          line('XFER:310-0010', '310-0010', 'Transfer from 310-0010 · CASH AT BANK - MAYBANK', { '320-0000': 20000 }, 28.6, 'in'),
        ] },
      ] },
      { kind: 'category', id: 'side:out', label: 'PAYMENTS', flow: 'out', totalLabel: 'Total payments', amountSen: 46000, pct: 60.5, cells: { '310-0010': 40000, '320-0000': 6000 }, children: [
        { kind: 'category', id: 'out:cat:purchases', label: 'Purchases', amountSen: 40000, pct: 52.6, cells: { '310-0010': 40000 }, children: [
          line('601-0003', '601-0003', '601-0003 · PURCHASE OF SOFA', { '310-0010': 40000 }, 52.6),
        ] },
        line('910-0000', '910-0000', '910-0000 · UTILITIES', { '320-0000': 6000 }, 7.9),
      ] },
      { kind: 'unassigned', id: 'unassigned:out', label: 'Unassigned payments', flow: 'out', totalLabel: 'Total unassigned payments', amountSen: 30000, pct: 39.5, cells: { '310-0010': 30000 }, children: [
        line('ADV', 'ADV', 'Supplier advances (预付)', { '310-0010': 30000 }, 39.5),
      ] },
    ],
  },
};
const lastPath = { value: '' };

vi.mock('../../conts/subDepartmentQueries', () => ({
  useSubDepartments: () => ({ data: { subDepartments: [
    { id: 's-gen', department: 'rental', name: 'Rental (general)', fixedKey: 'rental_general', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-dc', department: 'supply', name: 'Renovation (Dream Crafter)', fixedKey: 'dreamcrafter', staffDepartmentId: null, active: true, sort: 10 },
    { id: 's-co', department: 'shared', name: 'Company', fixedKey: 'company', staffDepartmentId: null, active: true, sort: 10 },
  ] } }),
}));
vi.mock('../../vendor/scm/lib/rp-report-queries', async (importOriginal) => ({
  ...(await importOriginal() as object),
  useRpReport: (from: string, to: string, accounts: string[], byParty: boolean) => {
    lastPath.value = `${from}|${to}|${accounts.join(',')}|${byParty}`;
    return { data: report, isLoading: false, isError: false };
  },
}));
vi.mock('../../vendor/scm/lib/accounting-queries', () => ({
  useAccounts: () => ({ data: { accounts: [
    { account_code: '310-0010', account_name: 'CASH AT BANK - MAYBANK', account_type: 'ASSET', is_active: true, acc_money: true },
    { account_code: '320-0000', account_name: 'CASH IN HAND', account_type: 'ASSET', is_active: true, acc_money: true },
    { account_code: '910-0000', account_name: 'UTILITIES', account_type: 'EXPENSE', is_active: true, acc_money: false },
  ] }, isLoading: false }),
}));
vi.mock('../../vendor/scm/lib/rp-report-pdf', async (importOriginal) => ({
  ...(await importOriginal() as object),
  generateRpPdf: vi.fn(async () => undefined),
  downloadRpXlsx: vi.fn(async () => undefined),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock('./ReportLayoutEditor', () => ({ ReportLayoutEditor: () => <div role="dialog" aria-label="Layout · Receipts & Payments">editor</div> }));
vi.mock('./MonthlyReport', () => ({
  MonthlyReport: (p: { title: string; withCumulative: boolean }) => <div role="region" aria-label={`Monthly · ${p.title}`}>{p.withCumulative ? 'with 累计' : 'no 累计'}</div>,
  ByMonthButton: ({ on, onToggle }: { on: boolean; onToggle: () => void }) => <button type="button" aria-pressed={on} onClick={onToggle}>By month</button>,
}));

import { ReceiptsPaymentsTab } from './ReceiptsPayments';
import { downloadRpXlsx, generateRpPdf } from '../../vendor/scm/lib/rp-report-pdf';

describe('the Cash Flow tab', () => {
  test('Total alone by default, a ticked account adds its own column, receipts above payments, each section its own subtotal name, the balance lines at the foot, brackets for a negative', () => {
    render(<ReceiptsPaymentsTab />);
    expect(screen.queryByText('310-0010', { selector: 'th' })).toBeNull();
    expect(screen.getByText('Total', { selector: 'th' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Column 310-0010'));
    expect(screen.getByText('310-0010', { selector: 'th' })).toBeTruthy();
    expect(screen.getByText('RECEIPTS')).toBeTruthy();
    expect(screen.getByText('PAYMENTS')).toBeTruthy();
    expect(screen.getByText('Total receipts').closest('tr')!.textContent).toContain('700.00');
    expect(screen.getByText('Total payments').closest('tr')!.textContent).toContain('460.00');
    expect(screen.getByText('Unassigned payments')).toBeTruthy();
    expect(screen.getByText('Total unassigned payments').closest('tr')!.textContent).toContain('300.00');
    expect(screen.getByText('Cash Surplus / (Deficit)').closest('tr')!.textContent).toContain('(60.00)');
    expect(screen.getByText('Balance b/f').closest('tr')!.textContent).toContain('(100.00)');
    expect(screen.getByText('Balance c/f').closest('tr')!.textContent).toContain('(160.00)');
    expect(screen.queryByText('Opening balance')).toBeNull();
    expect(screen.queryByText('Closing balance')).toBeNull();
    expect(screen.getByText('Card takings this period (swiped, not yet in the bank)').closest('tr')!.textContent).toContain('123.45');
    expect(screen.getByText('Card money in transit at period end').closest('tr')!.textContent).toContain('678.90');
    expect(screen.getByText('601-0003 · PURCHASE OF SOFA')).toBeTruthy();
    expect(screen.getByText('Supplier advances (预付)')).toBeTruthy();
    const purchases = screen.getByText('Purchases').closest('tr')!;
    expect(purchases.getAttribute('data-kind')).toBe('category');
    expect(purchases.textContent).toContain('400.00');
    expect(purchases.textContent).toContain('52.6%');
    expect(screen.getByText('601-0003 · PURCHASE OF SOFA').closest('tr')!.getAttribute('data-depth')).toBe('2');
    expect(screen.getByText('Supplier advances (预付)').closest('tr')!.textContent).toContain('39.5%');
    expect(screen.getByText('Total payments').closest('tr')!.textContent).toContain('60.5%');
    expect(screen.getByText('Total receipts').closest('tr')!.textContent).toContain('100.0%');
    expect(screen.getByText('%', { selector: 'th' })).toBeTruthy();
  });

  test('a figure opens the entries behind it — a category\'s figure, every row under it; the toggle changes the read; a tick adds a column', () => {
    render(<ReceiptsPaymentsTab />);
    fireEvent.click(screen.getByLabelText('Column 310-0010'));
    fireEvent.click(screen.getByLabelText('601-0003 · PURCHASE OF SOFA 310-0010'));
    expect(screen.getByText(/601-0003 · PURCHASE OF SOFA · 310-0010 — 1 entry/)).toBeTruthy();
    expect(screen.getByText('FOSHAN CHAIRS')).toBeTruthy();
    expect(screen.getByText(/Payment voucher PV-3/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Purchases total'));
    expect(screen.getByText(/Purchases — 1 entry/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Show debtor and creditor names'));
    expect(lastPath.value.endsWith('|true')).toBe(true);
    fireEvent.click(screen.getByLabelText('Column 320-0000'));
    expect(screen.getByText('320-0000', { selector: 'th' })).toBeTruthy();
    expect(lastPath.value).not.toContain('320-0000');
    expect(lastPath.value).not.toContain('310-0010');
  });

  test('PDF and Excel hand the report, its ticked columns and its fold to the exports (owner 2026-09-19: 显示什么就 export 什么)', () => {
    render(<ReceiptsPaymentsTab />);
    fireEvent.click(screen.getByText('PDF'));
    expect(vi.mocked(generateRpPdf)).toHaveBeenCalledWith(report, { columns: [], level: 'all', open: {} });
    fireEvent.click(screen.getByLabelText('Column 310-0010'));
    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }));
    fireEvent.click(screen.getByText('Excel'));
    expect(vi.mocked(downloadRpXlsx)).toHaveBeenCalledWith(report, { columns: ['310-0010'], level: 1, open: {} });
  });

  test('By month opens the monthly view with 累计; PDF steps aside; the column ticks stay (docs/bugs/0916)', () => {
    render(<ReceiptsPaymentsTab />);
    fireEvent.click(screen.getByRole('button', { name: 'By month' }));
    expect(screen.getByRole('region', { name: /Monthly · Cash flow/ }).textContent).toBe('with 累计');
    expect(screen.queryByText('Balance c/f')).toBeNull();
    expect((screen.getByText('PDF').closest('button') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText('Column 310-0010')).toBeTruthy();
  });

  test('L1 folds the rows to their categories; the Layout button opens the editor', () => {
    render(<ReceiptsPaymentsTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Level 1' }));
    expect(screen.queryByText('601-0003 · PURCHASE OF SOFA')).toBeNull();
    expect(screen.getByText('Purchases').closest('tr')!.textContent).toContain('400.00');
    expect(screen.getByText('910-0000 · UTILITIES')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('601-0003 · PURCHASE OF SOFA')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Layout' }));
    expect(screen.getByRole('dialog', { name: 'Layout · Receipts & Payments' })).toBeTruthy();
  });
});
