import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

let decode: ((v: string) => void) | null = null;

vi.mock('../lib/use-qr-scanner', () => ({
  useQrScanner: (onDecoded: (v: string) => void) => {
    decode = onDecoded;
    return {
      scanning: true, cameraError: null, torchSupported: false, torchOn: false,
      videoRef: { current: null }, start: async () => {}, stop: () => {}, toggleTorch: async () => {},
    };
  },
}));

const { PublicDoScanBasket } = await import('./PublicDoScanBasket');

const TOK = (c: string) => c.repeat(64);
const url = (c: string) => `https://erp.houzscentury.com/d/${TOK(c)}`;

let answers: Record<string, unknown> = {};

beforeEach(() => {
  decode = null;
  answers = {};
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { tokens?: string[] };
    const t = body.tokens?.[0] ?? '';
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ lines: [answers[t]] }) };
  }));
});
afterEach(() => vi.unstubAllGlobals());

const line = (token: string, doNumber: string, status: string, step: string | null, label = '') => ({
  token, doNumber, customerName: 'A Customer', area: 'Klang', status,
  step: step ? { status: step, label, note: 'note' } : null,
  blockReason: step ? null : 'This delivery order is on hold, so it must not move.',
});

async function open() {
  render(<PublicDoScanBasket />);
  await act(async () => { screen.getByText('Scan several delivery orders').click(); });
}
async function scan(c: string) {
  await act(async () => { decode!(url(c)); await Promise.resolve(); await Promise.resolve(); });
}

describe('the pile is uniform by construction', () => {
  test('a paper on a DIFFERENT rung is not added at all', async () => {
    answers[TOK('a')] = line(TOK('a'), 'HC-DO-1', 'LOADED', 'DISPATCHED', 'Confirm Loaded');
    answers[TOK('b')] = line(TOK('b'), 'HC-DO-2', 'IN_TRANSIT', 'DELIVERED', 'Confirm Delivered');

    await open();
    await scan('a');
    expect(screen.getByText('Scanned: 1')).toBeTruthy();

    await scan('b');
    expect(screen.getByText('Scanned: 1')).toBeTruthy();
    expect(screen.queryByText('HC-DO-2')).toBeNull();
    expect(screen.getByText(/HC-DO-2 was not added/)).toBeTruthy();
  });

  test('a second paper on the SAME rung is added', async () => {
    answers[TOK('a')] = line(TOK('a'), 'HC-DO-1', 'LOADED', 'DISPATCHED', 'Confirm Loaded');
    answers[TOK('b')] = line(TOK('b'), 'HC-DO-2', 'LOADED', 'DISPATCHED', 'Confirm Loaded');
    await open();
    await scan('a');
    await scan('b');
    expect(screen.getByText('Scanned: 2')).toBeTruthy();
    expect(screen.getByText('HC-DO-2')).toBeTruthy();
  });

  test('exactly ONE button, and its words come from the rung', async () => {
    answers[TOK('a')] = line(TOK('a'), 'HC-DO-1', 'LOADED', 'DISPATCHED', 'Confirm Loaded');
    await open();
    await scan('a');
    expect(screen.getByText('Confirm Loaded (1)')).toBeTruthy();
    expect(screen.queryByText(/Confirm Delivered/)).toBeNull();
    expect(screen.queryByText(/Confirm Departure/)).toBeNull();
  });

  test('a held paper is refused with the ladder own sentence', async () => {
    answers[TOK('a')] = line(TOK('a'), 'HC-DO-1', 'LOADED', 'DISPATCHED', 'Confirm Loaded');
    answers[TOK('b')] = line(TOK('b'), 'HC-DO-2', 'LOADED', null);
    await open();
    await scan('a');
    await scan('b');
    expect(screen.getByText('Scanned: 1')).toBeTruthy();
    expect(screen.getByText(/on hold/)).toBeTruthy();
  });

  test('emptying the basket releases the rung, so the next pile may be a different one', async () => {
    answers[TOK('a')] = line(TOK('a'), 'HC-DO-1', 'LOADED', 'DISPATCHED', 'Confirm Loaded');
    answers[TOK('b')] = line(TOK('b'), 'HC-DO-2', 'IN_TRANSIT', 'DELIVERED', 'Confirm Delivered');
    await open();
    await scan('a');
    await act(async () => { screen.getByText('Clear the list').click(); });

    await scan('b');
    expect(screen.getByText('Scanned: 1')).toBeTruthy();
    expect(screen.getByText('Confirm Delivered (1)')).toBeTruthy();
  });
});
