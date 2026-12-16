// node --test src/lib/cleaningInvoicePdfFile.test.mjs. An outside cleaning invoice comes out as a real PDF file
// (owner, 15 Dec 2026: the Outside billing screen's "Download invoice"). Synthetic invoice only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { writeFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, next) {
  if ((s.startsWith('.') || s.startsWith('/')) && !/\\.[a-z]+$/i.test(s)) { try { return await next(s + '.ts', c); } catch {} }
  return next(s, c);
}`));
const { cleaningInvoicePdf } = await import('../../functions/_lib/cleaningInvoicePdfFile.ts');
const { PDFDocument } = await import('pdf-lib');

const company = { legalName: 'ZZTEST Sdn. Bhd.', companyNumber: '000000-X', address: 'ZZTEST 1\nZZTEST 2', phone: '+60 3-0000 0000', email: 'zztest@example.test', logo: '' };
const inv = (o = {}) => ({
  invoiceNo: 'ZZTEST-SI-0001', invoiceDate: '2026-12-14', customerName: 'ZZTEST Client', phone: null, address: 'ZZTEST Address',
  totalSen: 9000, outstandingSen: 9000, status: 'OPEN',
  lines: [{ day: '2026-12-09', description: 'Basic clean, ZZTEST Address (09/12)', amountSen: 9000 }],
  payments: [], ...o,
});

test('a cleaning invoice comes out as a real PDF, paid and cancelled ones too', async () => {
  for (const o of [{}, { outstandingSen: 4000, payments: [{ paidAt: '2026-12-15', method: 'cash', amountSen: 5000, receiptNo: 'ZZTEST-OR-1', receiptStatus: 'FORMAL' }] }, { status: 'CANCELLED' }]) {
    const bytes = await cleaningInvoicePdf(inv(o), company);
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 1);
    assert.equal(doc.getTitle(), 'Invoice ZZTEST-SI-0001');
  }
});

test('many jobs run onto a second page', async () => {
  const lines = Array.from({ length: 70 }, (_, i) => ({ day: '2026-12-09', description: `Basic clean, ZZTEST unit ${i}`, amountSen: 9000 }));
  const doc = await PDFDocument.load(await cleaningInvoicePdf(inv({ lines, totalSen: 630000 }), company));
  assert.ok(doc.getPageCount() >= 2);
  if (process.env.SAMPLE_OUT) writeFileSync(process.env.SAMPLE_OUT, await cleaningInvoicePdf(inv(), company));
});
