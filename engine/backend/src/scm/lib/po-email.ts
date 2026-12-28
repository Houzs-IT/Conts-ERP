import { documentEmailHtml } from '../../services/email';
import { fmtDate } from '../shared/format';

export const PO_ATTACHMENT_CAP_BYTES = 5 * 1024 * 1024;

export const PO_ATTACHMENT_MIN_BYTES = 1024;

export function base64DecodedBytes(b64: string): number {
  const clean = b64.replace(/\s/g, '');
  if (clean.length === 0) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.floor((clean.length * 3) / 4) - padding;
}

export type PoAttachmentCheck =
  | { ok: true; attachment: { filename: string; content: string } | null }
  | { ok: false; message: string };

export function validatePoAttachment(pdfBase64: unknown, poNo: string): PoAttachmentCheck {
  if (pdfBase64 === undefined || pdfBase64 === null) return { ok: true, attachment: null };
  if (typeof pdfBase64 !== 'string') {
    return { ok: false, message: 'The attached PO document could not be read. Try Print PDF first, then send again.' };
  }
  const content = pdfBase64.trim();
  if (content.length === 0) return { ok: true, attachment: null };

  if (!/^[A-Za-z0-9+/=\s]+$/.test(content)) {
    return { ok: false, message: 'The attached PO document is not a valid PDF. Try Print PDF first, then send again.' };
  }

  const bytes = base64DecodedBytes(content);
  if (bytes < PO_ATTACHMENT_MIN_BYTES) {
    return { ok: false, message: 'The attached PO document is empty or incomplete. Try Print PDF first, then send again.' };
  }
  if (bytes > PO_ATTACHMENT_CAP_BYTES) {
    const mb = (bytes / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      message: `The PO document is too large to email (${mb} MB, limit 5 MB). Print it and send it to the supplier by hand.`,
    };
  }
  return { ok: true, attachment: { filename: `${poNo}.pdf`, content } };
}

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function isSendableEmail(addr: string | null | undefined): boolean {
  return EMAIL_RE.test((addr ?? '').trim());
}

export interface PoEmailRow {
  id: string;
  po_number: string | null;
  status: string | null;
  total_sen: number | null;
  currency: string | null;
  po_date: string | null;
  supplier?: { name?: string | null; email?: string | null } | null;
}

export function buildPurchaseOrderEmail(
  row: PoEmailRow,
  companyName: string,
  note?: string | null,
): { to: string; subject: string; html: string } | null {
  const to = (row.supplier?.email ?? '').trim();
  if (!isSendableEmail(to)) return null;

  const docNo = row.po_number ?? row.id;
  const total = (Number(row.total_sen ?? 0) / 100).toFixed(2);
  const currency = row.currency ?? 'MYR';

  return {
    to,
    subject: `${companyName} — Purchase Order ${docNo}`,
    html: documentEmailHtml({
      docTypeLabel: 'Purchase Order',
      docNo,
      recipientName: row.supplier?.name ?? 'Supplier',
      rows: [
        { label: 'PO No.', value: docNo },
        { label: 'Date', value: fmtDate(row.po_date) },
        { label: 'Total', value: `${currency} ${total}` },
      ],
      companyName,
      note: note && note.trim() ? note.trim() : null,
    }),
  };
}

/* Statuses a PO may be emailed in.

   DRAFT is barred because the order is not committed — the Procurement agent
   raises DRAFTs, and sending one would put an unapproved order in front of a
   supplier who may act on it.

   CANCELLED is barred for the sharper reason: emailing a cancelled PO tells a
   supplier to ship goods the company has already decided not to buy. The
   frontend hides the button in both states, but the button is not the gate —
   the API is reachable directly and the reopen/cancel flow can change the
   status between the page load and the click. */
const SENDABLE_PO_STATUSES: ReadonlySet<string> = new Set([
  'SUBMITTED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
]);

export function poSendRefusalForStatus(status: string | null | undefined): string | null {
  const s = String(status ?? '').toUpperCase();
  if (s === 'DRAFT') return 'Confirm the PO before sending it to the supplier.';
  if (s === 'CANCELLED') return 'This PO is cancelled. Reopen it before sending it to the supplier.';
  if (!SENDABLE_PO_STATUSES.has(s)) return `A PO in ${s || 'this'} status cannot be emailed to a supplier.`;
  return null;
}

export const PO_RESEND_WINDOW_MS = 60_000;
