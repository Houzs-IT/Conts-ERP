import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const fetchBlobUrl = vi.fn();

vi.mock('../../api/client', () => ({
  api: {
    fetchBlobUrl: (...a: unknown[]) => fetchBlobUrl(...a),
    downloadFile: vi.fn(),
  },
}));

const { DoLinePhotoStrip, doLinePhotoLightboxBase } = await import('./DoLinePhotoStrip');

const DO_ID = '0f9b7a52-6c11-4f6e-9a75-0d9c33b1a001';
const ITEM_ID = 'b5712e8b-bf87-4b7f-8780-70b86464184e';
const KEY = `so-items/HC-SO-002609/${ITEM_ID}/carried.jpg`;
const BASE = doLinePhotoLightboxBase(DO_ID, ITEM_ID);

let minted = 0;

beforeEach(() => {
  minted = 0;
  fetchBlobUrl.mockReset();
  globalThis.URL.createObjectURL = vi.fn(() => `blob:obj-${++minted}`);
  globalThis.URL.revokeObjectURL = vi.fn();
});

afterEach(() => { vi.restoreAllMocks(); });

describe('DoLinePhotoStrip', () => {
  it('renders a line with no photos as a dash and fires no request', async () => {
    render(<DoLinePhotoStrip doId={DO_ID} itemId={ITEM_ID} photoKeys={[]} />);

    expect(screen.getByText('—')).toBeTruthy();
    await waitFor(() => expect(fetchBlobUrl).not.toHaveBeenCalled());
  });

  it('shows the photo from the authed proxy, thumb tier first', async () => {
    fetchBlobUrl.mockResolvedValue('blob:thumb-tier');

    render(<DoLinePhotoStrip doId={DO_ID} itemId={ITEM_ID} photoKeys={[KEY]} />);

    const img = await screen.findByAltText('Line photo');
    expect(img).toHaveProperty('src', 'blob:thumb-tier');
    expect(screen.queryByText('err')).toBeNull();
    const [path, typeHint] = fetchBlobUrl.mock.calls[0] as [string, string];
    expect(path).toBe(`${BASE}/${encodeURIComponent(`${KEY}.thumb`)}`);
    expect(path).not.toContain('so-items/');
    expect(typeHint).toBe('image/jpeg');
  });

  it('falls back to the full object when the thumb tier fails (pre-thumb photo)', async () => {
    fetchBlobUrl
      .mockRejectedValueOnce(new Error('404'))
      .mockResolvedValueOnce('blob:full-fallback');

    render(<DoLinePhotoStrip doId={DO_ID} itemId={ITEM_ID} photoKeys={[KEY]} />);

    const img = await screen.findByAltText('Line photo');
    expect(img).toHaveProperty('src', 'blob:full-fallback');
    const paths = fetchBlobUrl.mock.calls.map((c) => c[0] as string);
    expect(paths[0]).toContain('.thumb');
    expect(paths[1]).toBe(`${BASE}/${encodeURIComponent(KEY)}`);
  });

  it('opens a viewer that streams the FULL object, key encoded as one segment', async () => {
    fetchBlobUrl.mockResolvedValue('blob:bytes');

    render(<DoLinePhotoStrip doId={DO_ID} itemId={ITEM_ID} photoKeys={[KEY]} />);
    await screen.findByAltText('Line photo');
    fetchBlobUrl.mockClear();

    await userEvent.click(screen.getByTitle('Open full size'));

    await waitFor(() => expect(fetchBlobUrl).toHaveBeenCalled());
    const [path, typeHint] = fetchBlobUrl.mock.calls[0] as [string, string];
    expect(path).toBe(`${BASE}/${encodeURIComponent(KEY)}`);
    expect(path).not.toContain('.thumb');
    expect(path).not.toContain('so-items/');
    expect(typeHint).toBe('image/jpeg');
  });

  it('marks a genuinely unreachable photo as err rather than an empty tile', async () => {
    fetchBlobUrl.mockRejectedValue(new Error('photo_not_found_in_r2'));

    render(<DoLinePhotoStrip doId={DO_ID} itemId={ITEM_ID} photoKeys={[KEY]} />);

    expect(await screen.findByText('err')).toBeTruthy();
    expect(screen.queryByAltText('Line photo')).toBeNull();
    expect(screen.queryByRole('button', { name: /err/i })).toBeNull();
  });
});
