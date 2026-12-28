/* Experience walk W1-16: after Save as Draft the quotation page was blank but for "Loading quotation…" for a few
   seconds. Pinned: the saved quotation is read into the cache its page reads before the page changes
   (prefetchQuotation), and a page still waiting draws its frame and the way back, never a bare loading line; a refusal
   says why with one Retry. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock('../../vendor/scm/lib/authed-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/authed-fetch')>()),
  authedFetch: async (path: string) => { h.asked.push(path); return { quotation: { id: 'q-1', quoteNo: 'QT-2612-002' } }; },
}));

import { prefetchQuotation } from '../../lib/renovation/api';
import { QuotationLoading } from './RenovationQuotationDetail';

afterEach(() => { cleanup(); h.asked.length = 0; });

describe('a quotation page is never a bare "Loading quotation…" (walk W1-16)', () => {
  test('while it loads: the way back and the shape of the page', () => {
    const back = vi.fn();
    render(<QuotationLoading error={null} onRetry={vi.fn()} onBack={back} />);
    expect(screen.queryByText(/Loading quotation/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to quotations' }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  test('a refusal says why, with one Retry', () => {
    const retry = vi.fn();
    render(<QuotationLoading error="That quotation is not in this company." onRetry={retry} onBack={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toContain('That quotation is not in this company.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  test('Save as Draft reads the new quotation into the cache the page reads', async () => {
    const client = new QueryClient();
    await prefetchQuotation(client, 'q-1');
    expect(h.asked).toEqual(['/renovation/quotations/q-1']);
    expect(client.getQueryData(['reno', 'quotation', 'q-1', 'current'])).toMatchObject({ quotation: { quoteNo: 'QT-2612-002' } });
  });
});
