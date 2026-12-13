import { describe, expect, test, vi } from 'vitest';
import { archivePrintedPdf, documentNumberOf, markDocumentNumber, noteRenderedFrom } from './printedPdfArchive';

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
    // No cost flag from the browser: the engine decides that from the document type.
    expect(send).toHaveBeenCalledWith('/api/doc-pdfs?number=TC-PO-2612-068', blob);
    archivePrintedPdf(blob, 'sales-orders.pdf', send);
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
  test('the version the PDF was drawn from goes with it, once, and never leaks into the next print', async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => undefined);
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    noteRenderedFrom({ doc_no: 'TC-SO-2612-006', updated_at: '2026-12-13T07:00:00.000Z' });
    archivePrintedPdf(blob, 'TC-SO-2612-006-ZZTEST.pdf', send);
    archivePrintedPdf(blob, 'TC-SO-2612-007-ZZTEST.pdf', send);
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenNthCalledWith(1, '/api/doc-pdfs?number=TC-SO-2612-006&version=2026-12-13T07%3A00%3A00.000Z', blob);
    expect(send).toHaveBeenNthCalledWith(2, '/api/doc-pdfs?number=TC-SO-2612-007', blob);
    vi.useRealTimers();
  });
  test('the document number goes into the PDF Subject (found even when the text is in the CJK font); lists untouched', () => {
    const doc = { setProperties: vi.fn() };
    markDocumentNumber(doc, 'TC-PO-2612-068-ZZTEST Supplier.pdf');
    expect(doc.setProperties).toHaveBeenCalledWith({ subject: 'TC-PO-2612-068' });
    markDocumentNumber(doc, 'purchase-orders.pdf');
    expect(doc.setProperties).toHaveBeenCalledTimes(1);
  });
});
