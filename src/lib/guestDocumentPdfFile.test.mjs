// node --test src/lib/guestDocumentPdfFile.test.mjs. The issued Invoice / Official Receipt as a real PDF (live test,
// 14 Dec 2026: get_pdf answered a guest document with HTML). Synthetic snapshot only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, next) {
  if ((s.startsWith('.') || s.startsWith('/')) && !/\\.[a-z]+$/i.test(s)) { try { return await next(s + '.ts', c); } catch {} }
  return next(s, c);
}`));
const { guestDocumentPdf } = await import('../../functions/_lib/guestDocumentPdfFile.ts');
const { PDFDocument } = await import('pdf-lib');

const snap = (docType) => ({
  docType, docNo: docType === 'receipt' ? 'ZZTEST-OR-0001' : 'ZZTEST-INV-0001', issuedAt: '2026-12-14T02:00:00.000Z', issuedBy: 'ZZTEST Person',
  company: { legalName: 'ZZTEST Sdn. Bhd.', companyNumber: '000000-X', address: 'ZZTEST 1\nZZTEST 2', phone: '+60 3-0000 0000', email: 'zztest@example.test', logo: '' },
  guest: { name: 'ZZTEST Guest', email: null, phone: null },
  booking: { id: 'r1', ref: 'ZZTEST1', channel: 'direct', channelLabel: 'Direct', unit: 'ZZTEST A-1', address: null, checkIn: '2026-12-20', checkOut: '2026-12-22', nights: 2, guests: 2 },
  lines: [{ label: 'Room', sub: '2 nights', amount: 40000 }, { label: 'Cleaning fee', amount: 5000 }],
  total: 45000, paidToDate: docType === 'receipt' ? 45000 : 0, balance: docType === 'receipt' ? 0 : 45000,
  ...(docType === 'receipt' ? { payment: { id: 'p1', receivedOn: '2026-12-14', method: 'bank_transfer', reference: 'ZZTEST', amount: 45000 } } : {}),
  note: null,
});

test('a guest invoice and receipt come out as real PDF files, voided ones too', async () => {
  for (const [kind, voided] of [['invoice', null], ['receipt', null], ['invoice', { at: '2026-12-14T03:00:00.000Z', reason: 'ZZTEST wrong dates' }]]) {
    const bytes = await guestDocumentPdf(snap(kind), voided);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
    const doc = await PDFDocument.load(bytes);
    assert.ok(doc.getPageCount() >= 1);
    assert.match(doc.getTitle() ?? '', kind === 'receipt' ? /Official receipt ZZTEST-OR-0001/ : /Invoice ZZTEST-INV-0001/);
  }
});

test('the connector copy is drawn from the masked snapshot; the print page and plain ?format=pdf stay as issued', async () => {
  const fs = await import('node:fs');
  const route = fs.readFileSync(new URL('../../functions/api/guest-documents/[id]/pdf.ts', import.meta.url), 'utf8');
  assert.match(route, /sp\.get\('for'\) === 'connector' \? connectorSnapshot\(snap, sees\) : snap/);
  assert.match(route, /return renderDocument\(snap, voided\);/);
  const { connectorSnapshot, SEES_NOTHING, MASKED } = await import('../../functions/_lib/mcpRedact.ts');
  const s = { ...snap('invoice'), guest: { name: 'ZZTEST Guest', email: null, phone: '+60 12-000 0000' } };
  const bytes = await guestDocumentPdf(connectorSnapshot(s, SEES_NOTHING), null);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.equal(connectorSnapshot(s, SEES_NOTHING).guest.phone, MASKED);
});
