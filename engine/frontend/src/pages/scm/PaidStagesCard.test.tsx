/* Self-check's list of renovation instalments paid in full with no invoice (owner, 29 Dec 2026): what each waits for,
   the switch that lets the system issue them, and issuing the ones nothing stops. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ authedFetch: vi.fn(), confirm: vi.fn(), perms: new Set<string>() }));
vi.mock('../../vendor/scm/lib/authed-fetch', () => ({ authedFetch: h.authedFetch }));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => h.confirm }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: (p: string) => h.perms.has(p) }) }));

import { PaidStagesCard } from './PaidStagesCard';

const stage = (soDocNo: string, why: string, over: object = {}) => ({
  soDocNo, projectName: `VISTA ${soDocNo}`, seq: 2, label: '2nd payment', pctBp: 3000, amountSen: 300_000, invoiceDate: '2026-12-06', why, docNo: null, heldBy: null, heldAt: null, ...over,
});
const invoice = (soDocNo: string, invoiceNumber: string, notPosted: string | null = null) => ({ soDocNo, seq: 2, label: '2nd payment', invoiceNumber, amountSen: 300_000, invoiceDate: '2026-12-06', notPosted });
let list: { on: boolean; stages: object[] };
let runs: Array<() => object>;
const writes = () => h.authedFetch.mock.calls.filter(([, init]) => init).map(([path, init]) => [path, (init as RequestInit).method, JSON.parse(String((init as RequestInit).body)) as unknown]);

beforeEach(() => {
  h.perms = new Set(['scm.payment_voucher.post', 'scm.renovation.bill']);
  h.confirm.mockReset().mockResolvedValue(true);
  list = { on: true, stages: [] };
  runs = [];
  h.authedFetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (!init) return list;
    if (path === '/renovation/paid-stages/run') return runs.shift()!();
    return { ok: true };
  });
});
const draw = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PaidStagesCard /></QueryClientProvider></MemoryRouter>);

describe('instalments paid in full with no invoice', () => {
  test('none: says so, with the switch, and offers nothing to issue', async () => {
    draw();
    expect(await screen.findByText('none')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  test('each says what it waits for; held ones are apart and not counted', async () => {
    list.stages = [
      stage('TC-SO-1', 'ready'), stage('TC-SO-2', 'cancelled', { docNo: 'TC-SI-2612-004' }), stage('TC-SO-3', 'no_account'), stage('TC-SO-4', 'credit_note', { amountSen: -5_000 }),
      stage('TC-SO-6', 'not_posted', { docNo: 'TC-SI-2612-009' }),
      stage('TC-SO-5', 'held', { heldBy: 'Fiona', heldAt: '2026-12-29T07:51:00+00:00' }),
    ];
    draw();
    expect(await screen.findByText('5 to bill')).toBeTruthy();
    const rows = within(screen.getByRole('table', { name: 'Instalments to bill' })).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe('TC-SO-1VISTA TC-SO-12nd paymentRM 3,000.0006/12/2026Ready: nothing stops it.');
    expect(rows[1]).toContain('Its invoice TC-SI-2612-004 was cancelled.');
    expect(rows[2]).toContain('One from before go-live gets it in Ledger setup, under Renovation contracts at go-live.');
    expect(screen.getByRole('link', { name: 'Ledger setup' }).getAttribute('href')).toBe('/scm/ledger-setup');
    expect(rows[3]).toContain('raise the credit note');
    expect(rows[4]).toContain('TC-SI-2612-009 on this contract is not in the books yet: press Book beside it on this page first.');
    expect(screen.getByRole('link', { name: 'TC-SO-1' }).getAttribute('href')).toBe('/scm/sales-orders/TC-SO-1');
    expect(screen.getByText('1 held: Hold invoices is ticked on the order')).toBeTruthy();
    expect(screen.getByText('Held by Fiona on 29/12/2026.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Issue 1 invoice now' })).toBeTruthy();
  });

  test('"Issue now" asks first, goes on until nothing is left for want of time, and names every invoice', async () => {
    list.stages = [stage('TC-SO-1', 'ready'), stage('TC-SO-2', 'ready')];
    runs = [
      () => ({ issued: [invoice('TC-SO-1', 'TC-SI-2612-001')], left: [{ soDocNo: 'TC-SO-2', reason: 'Not reached yet.', noTime: true }] }),
      () => ({ issued: [invoice('TC-SO-2', 'TC-SI-2612-002', 'no income account')], left: [{ soDocNo: 'TC-SO-3', reason: 'It could not be invoiced just now.', noTime: false }] }),
    ];
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Issue 2 invoices now' }));
    const said = await screen.findByText(/TC-SI-2612-001/);
    expect(said.textContent).toBe('Sales invoice TC-SI-2612-001 issued for 2nd payment: RM 3,000.00, dated 06/12/2026. Sales invoice TC-SI-2612-002 issued for 2nd payment: RM 3,000.00, dated 06/12/2026. Its journal is not posted yet (no income account); Self-check lists it. TC-SO-3: It could not be invoiced just now.');
    expect(h.confirm).toHaveBeenCalledTimes(1);
    expect(h.confirm.mock.calls[0]![0]).toMatchObject({ title: 'Issue 2 invoices now?', body: expect.stringContaining('RM 6,000.00 in all') });
    expect(writes()).toEqual([['/renovation/paid-stages/run', 'POST', {}], ['/renovation/paid-stages/run', 'POST', {}]]);
  });

  test('a run that reaches nothing is not asked again', async () => {
    list.stages = [stage('TC-SO-1', 'ready')];
    runs = [() => ({ issued: [], left: [{ soDocNo: 'TC-SO-1', reason: 'Not reached yet.', noTime: true }] })];
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Issue 1 invoice now' }));
    expect(await screen.findByText('No invoice was issued. TC-SO-1: Not reached yet.')).toBeTruthy();
  });

  test('switching it on asks first; switching it off does not', async () => {
    list.on = false;
    h.confirm.mockResolvedValueOnce(false);
    const view = draw();
    fireEvent.click(await screen.findByRole('checkbox'));
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(h.confirm.mock.calls[0]![0]).toMatchObject({ body: expect.stringContaining('Nothing is issued now: the ones listed here wait for the Issue button, or until more money is confirmed') });
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(writes()).toEqual([['/renovation/paid-stages/auto', 'PUT', { on: true }]]));
    view.unmount();
    list.on = true;
    draw();
    fireEvent.click(await screen.findByRole('checkbox'));
    await waitFor(() => expect(writes()).toContainEqual(['/renovation/paid-stages/auto', 'PUT', { on: false }]));
    expect(h.confirm).toHaveBeenCalledTimes(2);
  });

  test('without the right to bill there is no Issue button; without finance’s key there is no card and nothing is read', async () => {
    list.stages = [stage('TC-SO-1', 'ready')];
    h.perms.delete('scm.renovation.bill');
    const view = draw();
    expect(await screen.findByText('1 to bill')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    view.unmount();
    h.perms.clear();
    h.authedFetch.mockClear();
    draw();
    expect(screen.queryByTestId('paid-stages-card')).toBeNull();
    expect(h.authedFetch).not.toHaveBeenCalled();
  });
});
