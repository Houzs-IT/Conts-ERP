import { describe, expect, test, vi } from 'vitest';
import { archivePrintedPdf, documentNumberOf } from './printedPdfArchive';

describe('printed PDF archive (PDF option c)', () => {
  test('a document PDF is recognised by the number its file name starts with; lists and reports are not', () => {
    expect(documentNumberOf('TC-SO-2612-006-ZZTEST Customer.pdf')).toBe('TC-SO-2612-006');
    expect(documentNumberOf('TC-PO-2612-068_R2-ZZTEST Supplier.pdf')).toBe('TC-PO-2612-068_R2');
    expect(documentNumberOf('GRN-2612-00012-ZZTEST.pdf')).toBe('GRN-2612-00012');
    expect(documentNumberOf('TC-SI-2612-001.pdf')).toBe('TC-SI-2612-001');
    expect(documentNumberOf('sales-orders.pdf')).toBeNull();
    expect(documentNumberOf('general-ledger-2026-01-01-to-2026-12-31.pdf')).toBeNull();
  });
  test('upload on print: sent in the background, after the print, with the number; a failure is swallowed', async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => {
      throw new Error('ZZTEST offline');
    });
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    archivePrintedPdf(blob, 'TC-PO-2612-068-ZZTEST.pdf', send);
    expect(send).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledWith('/api/doc-pdfs?number=TC-PO-2612-068&cost=1', blob);
    archivePrintedPdf(blob, 'sales-orders.pdf', send);
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
