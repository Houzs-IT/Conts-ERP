/* "Hold invoices" on a renovation contract (owner, 29 Dec 2026): ticked at once; taken off it asks first when the system
   would invoice what is paid already, and says what it issued. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AutoBillState } from '../../lib/renovation/autoBill';

const h = vi.hoisted(() => ({ authedFetch: vi.fn(), confirm: vi.fn(), notify: vi.fn() }));
vi.mock('../../vendor/scm/lib/authed-fetch', async (orig) => ({ ...await orig<object>(), authedFetch: h.authedFetch }));
vi.mock('../../vendor/scm/lib/dialog-service', () => ({ serviceConfirm: h.confirm, serviceNotify: h.notify }));

import { BillHoldTick } from './BillHoldTick';

const DOC = 'TC-SO-2612-910';
const paid = [{ seq: 1, label: '1st payment', amountSen: 100_000, invoiceDate: '2026-12-02' }];
let state: AutoBillState | undefined;
let answer: () => unknown;
beforeEach(() => {
  h.confirm.mockReset().mockResolvedValue(true);
  h.notify.mockReset().mockResolvedValue(undefined);
  answer = () => ({ ok: true, invoices: [] });
  h.authedFetch.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === 'PUT') return answer();
    expect(path).toBe(`/renovation/sales-orders/${DOC}/billing`);
    return { instalments: [], ...(state ? { autoBill: state } : {}) };
  });
});
const draw = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BillHoldTick docNo={DOC} /></QueryClientProvider>);
const tick = async () => fireEvent.click(await screen.findByRole('checkbox', { name: 'Hold invoices' }));
const sent = () => h.authedFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT').map(([path, init]) => [path, JSON.parse(String((init as RequestInit).body)) as unknown]);

describe('Hold invoices', () => {
  test('ticking holds the contract without asking', async () => {
    state = { on: true, held: false, heldBy: null, heldAt: null, ready: paid };
    draw();
    await tick();
    await waitFor(() => expect(sent()).toEqual([[`/renovation/sales-orders/${DOC}/bill-hold`, { hold: true }]]));
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  test('held: says who held it, since when, and what waits', async () => {
    state = { on: true, held: true, heldBy: 'Fiona', heldAt: '2026-12-29T07:51:00.123+00:00', ready: paid };
    draw();
    expect((await screen.findByRole<HTMLInputElement>('checkbox')).checked).toBe(true);
    expect(screen.getByText('Held by Fiona on 29/12/2026. The system issues no invoice on this contract; Bill still works. Paid in full and waiting: 1st payment RM 1,000.00 dated 02/12/2026.')).toBeTruthy();
  });

  test('taking it off asks first, naming what will be invoiced; a no changes nothing', async () => {
    state = { on: true, held: true, heldBy: 'Fiona', heldAt: null, ready: paid };
    h.confirm.mockResolvedValue(false);
    draw();
    await tick();
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(String(h.confirm.mock.calls[0]![0].body)).toContain('1st payment RM 1,000.00 dated 02/12/2026');
    expect(sent()).toEqual([]);
  });

  test('taken off, the invoices the system issued are named', async () => {
    state = { on: true, held: true, heldBy: 'Fiona', heldAt: null, ready: paid };
    answer = () => ({ ok: true, invoices: [{ soDocNo: DOC, seq: 1, label: '1st payment', invoiceNumber: 'TC-SI-2612-001', amountSen: 100_000, invoiceDate: '2026-12-02', notPosted: null }] });
    draw();
    await tick();
    await waitFor(() => expect(h.notify).toHaveBeenCalledWith({ title: 'Hold taken off', body: 'Sales invoice TC-SI-2612-001 issued for 1st payment: RM 1,000.00, dated 02/12/2026.' }));
    expect(sent()).toEqual([[`/renovation/sales-orders/${DOC}/bill-hold`, { hold: false }]]);
  });

  test('nothing would be invoiced: taking it off does not ask', async () => {
    state = { on: false, held: true, heldBy: 'Fiona', heldAt: null, ready: paid };
    draw();
    await tick();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });

  test('a refusal is said', async () => {
    state = { on: true, held: false, heldBy: null, heldAt: null, ready: [] };
    answer = () => { throw Object.assign(new Error('409'), { status: 409, body: JSON.stringify({ error: 'contract_not_live', message: 'Only a live contract is invoiced.' }) }); };
    draw();
    await tick();
    await waitFor(() => expect(h.notify).toHaveBeenCalledWith({ title: 'Not saved', body: 'Only a live contract is invoiced.', tone: 'error' }));
  });

  test('nothing shows until the answer carries it', async () => {
    state = undefined;
    draw();
    await waitFor(() => expect(h.authedFetch).toHaveBeenCalled());
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
