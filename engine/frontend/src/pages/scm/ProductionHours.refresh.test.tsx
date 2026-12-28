/* Experience walk W4-10 (phone): Ali was on the clock when Complete was pressed. Complete stopped his clock on the
   server, but the screen kept "On the clock since 22:47" and "Running"; a second Stop was refused ("That person is not
   on the clock on this order") and the screen STILL showed him running. The hours are read again after Stop, Start or
   a correction whether the server took it or refused it, and after Complete; Complete's toast counts the clocks it
   stopped. Real hooks and a real query client; only the server is faked. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductionHours } from '../../vendor/scm/lib/production-order-queries';

const { authedFetch, notify } = vi.hoisted(() => ({ authedFetch: vi.fn(), notify: vi.fn() }));
vi.mock('../../vendor/scm/lib/authed-fetch', async (orig) => ({ ...(await orig<typeof import('../../vendor/scm/lib/authed-fetch')>()), authedFetch }));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => notify }));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => vi.fn(async () => true) }));

import { ProductionHoursPanel } from './ProductionHours';
import { completeProductionOrder, refreshAfterComplete } from '../../vendor/scm/lib/production-order-queries';
import { completedWords } from './renovationProductionParts';

const hours = (running: boolean): ProductionHours => ({
  budgetHours: 8,
  summary: { actualMinutes: 60, budgetMinutes: 480, varianceMinutes: -420, overBudget: false, running: running ? 1 : 0, people: [
    { personKey: 'tech-1', name: 'Ali', minutes: 60, running, entries: 1 },
  ] },
  entries: [{
    id: 'e1', person_key: 'tech-1', name: 'Ali', started_at: '2026-12-25T14:47:00Z', stopped_at: running ? null : '2026-12-25T15:47:00Z',
    notes: null, how: 'TIMER', minutes: 60, created_by_name: null, updated_by_name: null,
  }],
  me: 'user:9', canTime: true, canEnter: true, canSupervise: true,
});
const workers = [{ id: 'w1', person_key: 'tech-1', name: 'Ali', trade: null, how: 'ASSIGNED' as const }];

let serverRunning = true;
beforeEach(() => {
  serverRunning = true;
  authedFetch.mockReset();
  notify.mockReset();
  authedFetch.mockImplementation(async (path: string) => {
    if (path === '/production-orders/o1/hours') return hours(serverRunning);
    if (path === '/production-orders/o1/hours/stop') {
      throw Object.assign(new Error('That person is not on the clock on this order.'), { status: 409 });
    }
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(cleanup);

const mount = (qc: QueryClient) =>
  render(<QueryClientProvider client={qc}><ProductionHoursPanel orderId="o1" workers={workers} canAct phone /></QueryClientProvider>);

describe('worker hours after Stop and Complete', () => {
  it('a refused Stop reads the hours again, so a clock Complete already stopped no longer shows as running', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(qc);
    expect(await screen.findByText('Running')).toBeTruthy();
    serverRunning = false;
    fireEvent.click(screen.getByRole('button', { name: 'Stop time' }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Not stopped' })));
    await waitFor(() => expect(screen.queryByText('Running')).toBeNull());
    expect(screen.getAllByText('Not on the clock', { exact: false })).toHaveLength(2);
  });

  it('Complete reads the hours again', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(qc);
    expect(await screen.findByText('Running')).toBeTruthy();
    serverRunning = false;
    refreshAfterComplete(qc, 'o1');
    await waitFor(() => expect(screen.queryByText('Running')).toBeNull());
  });

  it('Complete counts the clocks its steps stopped', async () => {
    authedFetch.mockImplementation(async (_path: string, init?: { body?: string }) => {
      const step = (JSON.parse(init?.body ?? '{}') as { step?: string }).step;
      return { ok: true, step, stoppedClocks: step === 'grn' ? 1 : 0 };
    });
    await expect(completeProductionOrder('o1')).resolves.toEqual({ stoppedClocks: 1 });
    /* An older server sends no count: nothing is claimed. */
    authedFetch.mockImplementation(async () => ({ ok: true }));
    await expect(completeProductionOrder('o1')).resolves.toEqual({ stoppedClocks: 0 });
  });

  it('the Complete toast says how many clocks were stopped, and nothing when none were', () => {
    expect(completedWords('TC-PRO-2612-001', 1)).toBe('TC-PRO-2612-001 complete. GR and DO are ready. 1 clock stopped.');
    expect(completedWords('TC-PRO-2612-001', 2)).toBe('TC-PRO-2612-001 complete. GR and DO are ready. 2 clocks stopped.');
    expect(completedWords('TC-PRO-2612-001', 0)).toBe('TC-PRO-2612-001 complete. GR and DO are ready.');
  });
});
