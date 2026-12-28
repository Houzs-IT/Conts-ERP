import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

const DEDUP_MS = 1500;

export type QrScannerState = {
  scanning: boolean;
  cameraError: string | null;
  torchSupported: boolean;
  torchOn: boolean;
};

export type QrScanner = QrScannerState & {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  start: () => Promise<void>;
  stop: () => void;
  toggleTorch: () => Promise<void>;
};

export function useQrScanner(onDecoded: (value: string) => void): QrScanner {
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastHitRef = useRef<{ value: string; at: number }>({ value: '', at: 0 });
  const onDecodedRef = useRef(onDecoded);
  onDecodedRef.current = onDecoded;

  const stop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    setScanning(false);
    setTorchOn(false);
  }, []);

  useEffect(() => stop, [stop]);

  const start = useCallback(async () => {
    if (streamRef.current) return;
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 2560 },
          height: { ideal: 1440 },
        },
        audio: false,
      });
      streamRef.current = stream;

      try {
        const track: MediaStreamTrack | undefined = stream.getVideoTracks()[0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- lib.dom types getVideoTracks()[0] as always present; a stream can arrive with no video track and this whole block is best-effort.
        const getCaps = track?.getCapabilities as
          | (() => MediaTrackCapabilities & { focusMode?: string[]; torch?: boolean })
          | undefined;
        const caps = getCaps ? getCaps.call(track) : undefined;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- same optimism: `track` is only always-truthy to the compiler.
        if (track && caps?.focusMode?.includes('continuous')) {
          await track.applyConstraints({
            advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
          });
        }
        setTorchSupported(!!caps?.torch);
      } catch {
        /* focus and torch are niceties; the scan proceeds without them */
      }
      setScanning(true);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      setCameraError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Camera blocked. Allow camera access for this site (tap the lock icon in the address bar), then tap Scan again.'
          : 'Could not open the camera. Make sure no other app is using it and that this page is on https.',
      );
    }
  }, []);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      /* Some lenses advertise torch and refuse it while streaming. Leave the
         state alone rather than showing a button that lies about being on. */
    }
  }, [torchOn]);

  useEffect(() => {
    const stream = streamRef.current;
    const video = videoRef.current;
    if (!scanning || !stream || !video) return;

    video.srcObject = stream;
    video.setAttribute('playsinline', 'true');
    video.muted = true;
    video.play().catch((e: unknown) => {
      const name = e instanceof DOMException ? e.name : '';
      if (name === 'AbortError') return;
      setCameraError('The camera opened but the picture would not start. Close this page and open it again.');
    });

    if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
    const canvas = canvasRef.current;

    let nativeDetector: BarcodeDetectorLike | null = null;
    if (typeof window !== 'undefined' && window.BarcodeDetector) {
      try {
        nativeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        nativeDetector = null;
      }
    }

    let stopped: boolean = false;
    let lastDecode = 0;
    const THROTTLE_MS = nativeDetector ? 60 : 90;

    const onHit = (value: string) => {
      if (stopped || !value) return;
      const now = performance.now();
      const last = lastHitRef.current;
      if (value === last.value && now - last.at < DEDUP_MS) {
        lastHitRef.current = { value, at: now };
        return;
      }
      lastHitRef.current = { value, at: now };
      onDecodedRef.current(value);
    };

    const tick = async () => {
      if (stopped) return;
      const now = performance.now();
      let hit: string | null = null;

      if (now - lastDecode >= THROTTLE_MS && video.videoWidth > 0 && video.readyState >= 2) {
        lastDecode = now;
        if (nativeDetector) {
          try {
            const codes = await nativeDetector.detect(video);
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- `stopped` is written by the cleanup closure across this await, which control-flow analysis does not follow; this check is what stops a decode already in flight from firing after the camera closed.
            if (stopped) return;
            const first = codes.find((cd) => cd.rawValue);
            if (first?.rawValue) hit = first.rawValue;
          } catch {
            nativeDetector = null;
          }
        } else {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            const scale = Math.min(1, 1440 / Math.max(vw, vh));
            const cw = Math.max(1, Math.round(vw * scale));
            const ch = Math.max(1, Math.round(vh * scale));
            canvas.width = cw;
            canvas.height = ch;
            ctx.drawImage(video, 0, 0, cw, ch);
            let imageData: ImageData | null = null;
            try {
              imageData = ctx.getImageData(0, 0, cw, ch);
            } catch {
              imageData = null;
            }
            if (imageData) {
              const code = jsQR(imageData.data, cw, ch, { inversionAttempts: 'attemptBoth' });
              if (code?.data) hit = code.data;
            }
          }
        }
      }

      if (hit) onHit(hit);
      rafRef.current = requestAnimationFrame(() => void tick());
    };
    rafRef.current = requestAnimationFrame(() => void tick());

    return () => {
      stopped = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [scanning]);

  return { scanning, cameraError, torchSupported, torchOn, videoRef, start, stop, toggleTorch };
}
