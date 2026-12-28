import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { useQrScanner } from './use-qr-scanner';

let frames: string[] = [];
let pending: FrameRequestCallback[] = [];
let now = 0;

function Harness({ onDecoded }: { onDecoded: (v: string) => void }) {
  const s = useQrScanner(onDecoded);
  return (
    <div>
      <video ref={s.videoRef} data-testid="v" />
      <button onClick={() => void s.start()}>start</button>
    </div>
  );
}

async function tickFrames(n: number, msPerFrame = 100) {
  for (let i = 0; i < n; i += 1) {
    const cb = pending.pop();
    pending = [];
    if (!cb) return;
    now += msPerFrame;
    await act(async () => {
      cb(now);
      await Promise.resolve();
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  frames = [];
  pending = [];
  now = 0;

  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    pending.push(cb);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});

  vi.stubGlobal(
    'BarcodeDetector',
    class {
      async detect() {
        const v = frames.shift();
        return v ? [{ rawValue: v, format: 'qr_code' }] : [];
      }
    },
  );

  const track = { stop: vi.fn(), getCapabilities: () => ({}), applyConstraints: vi.fn() };
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getVideoTracks: () => [track], getTracks: () => [track] })) },
  });

  Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, value: 1280 });
  Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, value: 720 });
  Object.defineProperty(HTMLVideoElement.prototype, 'readyState', { configurable: true, value: 4 });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});

afterEach(() => vi.unstubAllGlobals());

describe('the camera keeps decoding', () => {
  test('three different codes in a row all arrive — the loop does not stop on a hit', async () => {
    const got: string[] = [];
    const { getByText } = render(<Harness onDecoded={(v) => got.push(v)} />);
    await act(async () => { getByText('start').click(); });

    frames = ['https://x/d/' + 'a'.repeat(64), 'https://x/d/' + 'b'.repeat(64), 'https://x/d/' + 'c'.repeat(64)];
    await tickFrames(3);

    expect(got).toHaveLength(3);
    expect(new Set(got).size).toBe(3);
  });

  test('a paper HELD in front of the lens adds exactly once', async () => {
    const got: string[] = [];
    const { getByText } = render(<Harness onDecoded={(v) => got.push(v)} />);
    await act(async () => { getByText('start').click(); });

    const one = 'https://x/d/' + 'a'.repeat(64);
    frames = Array.from({ length: 10 }, () => one);
    await tickFrames(10, 100);
    expect(got).toEqual([one]);

    frames = [one];
    await tickFrames(1, 2000);
    expect(got).toEqual([one, one]);
  });

  test('a frame with nothing in it is not an event', async () => {
    const got: string[] = [];
    const { getByText } = render(<Harness onDecoded={(v) => got.push(v)} />);
    await act(async () => { getByText('start').click(); });
    frames = [];
    await tickFrames(5);
    expect(got).toEqual([]);
    expect(pending.length).toBeGreaterThan(0);
  });
});
