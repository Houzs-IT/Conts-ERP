import { humanApiError } from './authed-fetch';
import { readAuthToken } from '../../../lib/authToken';
import {
  consumeCorrelated,
  correlateError,
  correlatedFetch,
  requestIdFromError,
  requestIdFromResponse,
} from '../../../lib/requestCorrelation';
import { companyHeader } from '../../../lib/activeCompany';
import { isCompressibleImage, prepareImageForUpload } from '../../../lib/imagePipeline';

const API_URL =
  ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL
    || (import.meta.env.PROD ? '' : 'https://conts-scm-engine.invalid')) + '/api/scm';

const token = (): string => {
  const t = readAuthToken();
  if (!t) throw new Error('Your session has expired — please sign in again.');
  return t;
};

// Multi-company (Phase 0c): stamp the active company on every slip request so
// the backend's companyContext resolves it. The id comes from the SHARED
// accessor (src/lib/activeCompany.ts) — the local re-implementation that read
// 'houzs.activeCompanyId' straight out of localStorage is gone, because the key
// is now session-scoped and a second copy of the rule silently sent the wrong
// tenant. Absent → NO header → backend falls back to its hostname default, so
// single-company Houzs is unchanged. Read FRESH per request so a mid-session
// company switch is picked up immediately.

const SLIP_UPLOAD_TIMEOUT_MS = 120_000;
const SLIP_TIMEOUT_MS = 60_000;

async function slipFetch(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  let signal: AbortSignal | undefined;
  try { signal = AbortSignal.timeout(timeoutMs); } catch { signal = undefined; }
  try {
    return await correlatedFetch(input, { ...init, signal });
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      throw correlateError(
        new Error('The request took too long — please check your connection and try again.'),
        requestIdFromError(e),
      );
    }
    throw e;
  }
}

export type SlipUrlResponse = { url: string; contentType: string };
export type SlipInitRequest = {
  fileSize: number;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  contentHash: string;
};
export type SlipInitResponse = { uploadSessionId: string; r2Key: string };
export type SlipConfirmResponse = { ok: boolean };

export const ALLOWED_SLIP_MIMES = [
  'image/jpeg', 'image/png', 'image/webp', 'application/pdf',
] as const;
export const MAX_SLIP_SIZE_BYTES = 5 * 1024 * 1024;

async function fetchSlipAsObjectUrl(path: string): Promise<SlipUrlResponse> {
  const res = await slipFetch(`${API_URL}${path}`, {
    headers: { authorization: `Bearer ${token()}`, ...companyHeader() },
  }, SLIP_TIMEOUT_MS);
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  const contentType = res.headers.get('content-type') ?? 'image/jpeg';
  return consumeCorrelated(res, async () => ({
    url: URL.createObjectURL(await res.blob()),
    contentType,
  }));
}

export async function fetchSoSlipUrl(docNo: string): Promise<SlipUrlResponse> {
  return fetchSlipAsObjectUrl(`/mfg-sales-orders/${encodeURIComponent(docNo)}/slip-url`);
}

export async function fetchPaymentSlipUrl(
  docNo: string,
  paymentId: string,
): Promise<SlipUrlResponse> {
  return fetchSlipAsObjectUrl(
    `/mfg-sales-orders/${encodeURIComponent(docNo)}/payments/${encodeURIComponent(paymentId)}/slip-url`,
  );
}

export async function fetchScanSlipImageBlobUrl(key: string): Promise<string> {
  const res = await slipFetch(`${API_URL}/scan-so/slip-image?key=${encodeURIComponent(key)}`, {
    headers: { authorization: `Bearer ${token()}`, ...companyHeader() },
  }, SLIP_TIMEOUT_MS);
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  return consumeCorrelated(res, async () => URL.createObjectURL(await res.blob()));
}

export type ScanPaymentMatch = { value: string; confidence: number; reason: string };
export type ScanPaymentReceipt = {
  paymentMethodMatch:   ScanPaymentMatch | null;
  bankMatch:            ScanPaymentMatch | null;
  onlineTypeMatch:      ScanPaymentMatch | null;
  installmentPlanMatch: ScanPaymentMatch | null;
  approvalCode:         string | null;
  amountRm:             number | null;
  /* Spec 2 (2026-06-24) — the receipt's SWIPE date (YYYY-MM-DD) → the payment
     row's paid_at. THIS CAN BE A PAST DATE (the salesperson may open the SO a
     few days after collecting the money), so the caller must NOT clamp it to
     today. null when the OCR read no date. */
  paidAt:               string | null;
};

export async function scanPaymentReceipt(file: File): Promise<ScanPaymentReceipt> {
  const form = new FormData();
  form.append('file', file);
  const res = await slipFetch(`${API_URL}/scan-payment/extract`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token()}`, ...companyHeader() },
    body: form,
  }, SLIP_UPLOAD_TIMEOUT_MS);
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  const json = await consumeCorrelated(
    res,
    () => res.json() as Promise<{ data?: { extracted?: ScanPaymentReceipt } }>,
  );
  const extracted = json.data?.extracted;
  if (!extracted) throw correlateError(
    new Error("We couldn't read any details from that receipt photo. Please fill the payment in manually."),
    requestIdFromResponse(res),
  );
  return extracted;
}

export async function sha256Hex(file: File | Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function initSlipUpload(file: File): Promise<SlipInitResponse> {
  const hash = await sha256Hex(file);
  const body: SlipInitRequest = {
    fileSize: file.size,
    contentType: file.type as SlipInitRequest['contentType'],
    contentHash: hash,
  };
  const res = await slipFetch(`${API_URL}/slips/init`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token()}`,
      'content-type': 'application/json',
      ...companyHeader(),
    },
    body: JSON.stringify(body),
  }, SLIP_TIMEOUT_MS);
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  return consumeCorrelated(res, () => res.json() as Promise<SlipInitResponse>);
}

async function uploadSlipBytes(sessionId: string, file: File): Promise<void> {
  const res = await slipFetch(`${API_URL}/slips/${encodeURIComponent(sessionId)}/upload`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token()}`,
      'content-type': file.type,
      ...companyHeader(),
    },
    body: file,
  }, SLIP_UPLOAD_TIMEOUT_MS);
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
}

async function confirmUpload(sessionId: string): Promise<SlipConfirmResponse> {
  const res = await slipFetch(`${API_URL}/slips/${sessionId}/confirm`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token()}`, ...companyHeader() },
  }, SLIP_TIMEOUT_MS);
  if (!res.ok) {
    const text = await res.text().catch(() => '<no body>');
    throw correlateError(new Error(humanApiError(res.status, text)), requestIdFromResponse(res));
  }
  return consumeCorrelated(res, () => res.json() as Promise<SlipConfirmResponse>);
}

export type SlipUploadPhase = 'init' | 'put' | 'confirm';

export interface UploadSlipOptions {
  file: File;
  onProgress?: (phase: SlipUploadPhase) => void;
}

export interface UploadSlipResult {
  uploadSessionId: string;
  r2Key: string;
}

export async function uploadSlipFull(opts: UploadSlipOptions): Promise<UploadSlipResult> {
  let file = opts.file;
  if (isCompressibleImage(file)) {
    const prepared = await prepareImageForUpload(file, { wantThumb: false });
    file = prepared.file;
    if (file.size > MAX_SLIP_SIZE_BYTES) {
      throw new Error(
        'This photo is still over 5 MB after compression - please retake it at a lower resolution.',
      );
    }
  }

  opts.onProgress?.('init');
  const init = await initSlipUpload(file);

  opts.onProgress?.('put');
  let putErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await uploadSlipBytes(init.uploadSessionId, file);
      putErr = undefined;
      break;
    } catch (err) {
      putErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (putErr) throw putErr;

  opts.onProgress?.('confirm');
  await confirmUpload(init.uploadSessionId);
  return { uploadSessionId: init.uploadSessionId, r2Key: init.r2Key };
}
