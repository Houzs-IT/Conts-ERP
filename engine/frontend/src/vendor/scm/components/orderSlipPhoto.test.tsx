import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

const fetchSlip = vi.fn();
vi.mock('../lib/slip', () => ({ fetchScanSlipImageBlobUrl: (k: string) => fetchSlip(k) }));

import { OrderSlipPhoto } from './OrderSlipPhoto';

afterEach(() => { cleanup(); fetchSlip.mockReset(); });

describe('OrderSlipPhoto', () => {
  it('shows the photo once it loads, and links it full size', async () => {
    fetchSlip.mockResolvedValue('blob:slip-1');
    render(<OrderSlipPhoto imageKey="k1" />);
    const img = await screen.findByRole('img');
    expect(img.getAttribute('src')).toBe('blob:slip-1');
    expect(img.closest('a')?.getAttribute('href')).toBe('blob:slip-1');
  });

  it('asks for the key it was given', async () => {
    fetchSlip.mockResolvedValue('blob:slip-2');
    render(<OrderSlipPhoto imageKey="k2" />);
    await screen.findByRole('img');
    expect(fetchSlip).toHaveBeenCalledWith('k2');
  });

  it('says a failure OUT LOUD instead of rendering an empty card', async () => {
    fetchSlip.mockRejectedValue(new Error('not found'));
    render(<OrderSlipPhoto imageKey="k3" />);
    await waitFor(() => {
      expect(screen.getByText(/could not be loaded, which is not the same as this/i)).toBeTruthy();
    });
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('shows a loading line rather than nothing while it fetches', () => {
    fetchSlip.mockReturnValue(new Promise(() => {}));
    render(<OrderSlipPhoto imageKey="k4" />);
    expect(screen.getByText(/Loading/i)).toBeTruthy();
  });
});
