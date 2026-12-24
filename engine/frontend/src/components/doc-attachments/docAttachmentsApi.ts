import { fmtDateTime } from '@2990s/shared';
import { authedFetch, API_URL } from '../../vendor/scm/lib/authed-fetch';
import { readAuthPass, readAuthToken } from '../../lib/authToken';
import { companyHeader } from '../../lib/activeCompany';
import { prepareImageForUpload } from '../../lib/imagePipeline';
import { correlatedFetch } from '../../lib/requestCorrelation';

export type DocType =
  | 'quotation' | 'sales_order' | 'variation_order' | 'purchase_order' | 'production_order' | 'delivery_order' | 'goods_received'
  | 'delivery_return' | 'purchase_return' | 'purchase_invoice' | 'sales_invoice' | 'receipt'
  | 'credit_note' | 'official_receipt' | 'deposit_invoice' | 'payment_voucher' | 'ap_invoice';

export interface DocFile {
  id: string;
  name: string;
  mime: string;
  kind: 'image' | 'video' | 'pdf' | 'file';
  size: number;
  caption: string;
  source: 'upload' | 'import' | 'legacy' | 'pod' | 'evidence';
  by: string | null;
  at: string;
  lineId: string | null;
  readOnly: boolean;
  from?: string;
  home?: { type: DocType; id: string };
}

export interface LineFiles { id: string; lineNo: number; sku: string; description: string; files: DocFile[] }

export interface DocFilesResponse { ready: boolean; doc?: { type: DocType; id: string; no: string }; files: DocFile[]; lines?: LineFiles[] }

export const DOC_LABEL: Record<DocType, string> = {
  quotation: 'Quotation', sales_order: 'Sales order', variation_order: 'Variation order', production_order: 'Production order', purchase_order: 'Purchase order',
  delivery_order: 'Delivery order', goods_received: 'Goods received', delivery_return: 'Delivery return',
  purchase_return: 'Purchase return', purchase_invoice: 'Purchase invoice', sales_invoice: 'Sales invoice', receipt: 'Receipt',
  credit_note: 'Credit / debit note', official_receipt: 'Official receipt', deposit_invoice: 'Deposit invoice',
  payment_voucher: 'Payment voucher', ap_invoice: 'AP invoice',
};

const PREFIX: Record<DocType, string> = {
  quotation: '/renovation/quotations', sales_order: '/mfg-sales-orders', variation_order: '/renovation/variation-orders',
  purchase_order: '/mfg-purchase-orders', production_order: '/production-orders', delivery_order: '/delivery-orders-mfg', goods_received: '/grns',
  delivery_return: '/delivery-returns', purchase_return: '/purchase-returns', purchase_invoice: '/purchase-invoices',
  sales_invoice: '/sales-invoices', receipt: '/receipts', credit_note: '/credit-notes', official_receipt: '/accounting/receipts',
  deposit_invoice: '/deposit-invoices', payment_voucher: '/payment-vouchers', ap_invoice: '/ap-invoices',
};

export function docPagePath(type: DocType, id: string): string {
  const e = encodeURIComponent(id);
  switch (type) {
    case 'quotation': return `/scm/renovation/quotations/${e}`;
    case 'sales_order': return `/scm/sales-orders/${e}`;
    case 'variation_order': return `/scm/renovation/variation-orders/${e}`;
    case 'purchase_order': return `/scm/purchase-orders/${e}`;
    case 'production_order': return `/scm/production-orders/${e}`;
    case 'delivery_order': return `/scm/delivery-orders/${e}`;
    case 'goods_received': return `/scm/grns/${e}`;
    case 'delivery_return': return `/scm/delivery-returns/${e}`;
    case 'purchase_return': return `/scm/purchase-returns/${e}`;
    case 'purchase_invoice': return `/scm/purchase-invoices/${e}`;
    case 'sales_invoice': return `/scm/sales-invoices/${e}`;
    case 'receipt': return '/scm/receipts';
    case 'credit_note': return '/scm/credit-notes';
    case 'official_receipt': return '/scm/official-receipts';
    case 'deposit_invoice': return '/scm/deposit-invoices';
    case 'payment_voucher': return `/scm/payment-vouchers/${e}`;
    case 'ap_invoice': return '/scm/ap-invoices';
  }
}

const base = (type: DocType, id: string) => `${PREFIX[type]}/${encodeURIComponent(id)}/attachments`;
export const filesBaseUrl = (type: DocType, id: string) => `/api/scm${base(type, id)}`;

export const fileBaseUrl = (f: DocFile, type: DocType, id: string) => (f.home ? filesBaseUrl(f.home.type, f.home.id) : filesBaseUrl(type, id));

export const ACCEPT = 'image/*,video/*,application/pdf,.heic,.heif';
export const MAX_FILE_MB = 25;
export const MAX_VIDEO_MB = 95;

export const docFilesKey = (type: DocType, id: string) => ['doc-attachments', type, id] as const;

export const lineLabel = (l: Pick<LineFiles, 'lineNo' | 'sku' | 'description'>) =>
  [`Line ${l.lineNo}`, [l.sku, l.description && l.description !== l.sku ? l.description : ''].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

export async function listDocFiles(type: DocType, id: string): Promise<DocFilesResponse> {
  try {
    return await authedFetch<DocFilesResponse>(base(type, id));
  } catch (e) {
    if (/not switched on|not_ready/i.test(String((e as Error | null)?.message ?? e))) return { ready: false, files: [] };
    throw e;
  }
}

export async function fetchDocFileBlob(type: DocType, id: string, fileId: string): Promise<Blob> {
  const pass = readAuthPass();
  const res = await correlatedFetch(`${API_URL}${base(type, id)}/${encodeURIComponent(fileId)}`, {
    headers: { authorization: `Bearer ${readAuthToken()}`, ...(pass ? { 'x-session-pass': pass } : {}), ...companyHeader() },
  });
  if (!res.ok) throw new Error(`attachment ${res.status}`);
  return res.blob();
}

export const setCaption = (type: DocType, id: string, fileId: string, caption: string) =>
  authedFetch<{ ok: true }>(`${base(type, id)}/${encodeURIComponent(fileId)}`, { method: 'PATCH', body: JSON.stringify({ caption }) });

export const removeDocFile = (type: DocType, id: string, fileId: string) =>
  authedFetch<{ ok: true }>(`${base(type, id)}/${encodeURIComponent(fileId)}`, { method: 'DELETE' });

export function mimeOf(file: File): string {
  const t = (file.type || '').toLowerCase();
  if (t) return t === 'image/jpg' ? 'image/jpeg' : t;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return ({ heic: 'image/heic', heif: 'image/heif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp' } as Record<string, string>)[ext] ?? '';
}

export function refusal(file: File): string | null {
  const m = mimeOf(file);
  const video = /^video\/(mp4|quicktime|webm|3gpp)$/.test(m);
  const ok = video || /^image\/(jpeg|png|webp|gif|heic|heif)$/.test(m) || m === 'application/pdf';
  if (!ok) return `${file.name}: only photos, videos and PDFs can be attached.`;
  const cap = video ? MAX_VIDEO_MB : MAX_FILE_MB;
  if (file.size > cap * 1024 * 1024) return `${file.name} is over ${cap} MB.`;
  return null;
}

export async function sha256Of(file: Blob): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface UploadResult { ok: true; duplicate: boolean; id?: string; message?: string }

export async function uploadDocFile(
  type: DocType, id: string, file: File,
  opts: { caption?: string; source?: 'upload' | 'import' | 'pod'; sha256?: string; lineId?: string | null; onProgress?: (fraction: number) => void } = {},
): Promise<UploadResult> {
  const sha256 = opts.sha256 ?? (await sha256Of(file));
  const mime = mimeOf(file);
  const body = mime.startsWith('image/') ? (await prepareImageForUpload(file)).file : file;
  const sendMime = body === file ? mime : (body.type || mime);
  const q = new URLSearchParams({ name: file.name, sha256, source: opts.source ?? 'upload' });
  if (opts.caption) q.set('caption', opts.caption);
  if (opts.lineId) q.set('lineId', opts.lineId);
  const token = readAuthToken();
  if (!token) throw new Error('Your session has expired. Please sign in again.');
  const pass = readAuthPass();
  return new Promise<UploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${API_URL}${base(type, id)}?${q.toString()}`);
    xhr.setRequestHeader('authorization', `Bearer ${token}`);
    if (pass) xhr.setRequestHeader('x-session-pass', pass);
    for (const [k, v] of Object.entries(companyHeader())) xhr.setRequestHeader(k, v);
    xhr.setRequestHeader('content-type', sendMime);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { /* plain text answer */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(json as unknown as UploadResult);
      else reject(new Error(String(json.message ?? json.error ?? `Upload failed (${xhr.status}).`)));
    };
    xhr.onerror = () => reject(new Error('The upload did not reach the server. Check the connection and try again.'));
    xhr.send(body);
  });
}

export function formatSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatWhen(iso: string): string {
  if (!iso) return '';
  return fmtDateTime(iso);
}
