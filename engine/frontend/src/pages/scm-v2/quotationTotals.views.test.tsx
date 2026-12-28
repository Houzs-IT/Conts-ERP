/* Experience walk W1-3 (card M11): one quotation showed three different totals on the new form, the edit form and the
 * saved quotation, and the quick-view drawer a fourth layout. Every screen now shows what the PDF prints, in the owner's
 * words (25 Dec 2026, PR #1986): Subtotal = the lines after their own discounts, Total discount = the whole-quotation
 * discount, Total. The lines' own discounts stay visible in a muted note under Subtotal ("Includes line discounts of
 * RM 175.00": the RM 175 the walker gave). This feeds one quotation through the four screens and the real PDF. */
import { cleanup, render, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocHeader, DocLine, DocSection, QuotationListRow, QuotationView } from '../../lib/renovation/api';
import { DEFAULT_BRANDING, clearBrandingLogoCache, setBrandingCache } from '../../lib/branding';

const h = vi.hoisted(() => ({ view: null as unknown }));

vi.mock('../../lib/renovation/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/renovation/api')>()),
  useQuotation: () => ({ data: h.view, error: null, isLoading: false }),
  useQuotationNumberInAddress: () => undefined,
  useBrands: () => ({ data: { brands: [] } }),
  useTerms: () => ({ data: { templates: [] } }),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true, pageAccess: () => 'full', user: { id: 1 } }) }));
vi.mock('../../hooks/useStaffLookup', () => ({ useStaffLookup: () => ({ nameOf: () => 'Ali' }) }));
vi.mock('../../vendor/scm/lib/mfg-products-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mfg-products-queries')>()),
  useMfgProductsByCodes: () => ({ data: undefined, isLoading: true, byCode: new Map() }),
}));
vi.mock('../../vendor/scm/lib/renovation-catalog-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/renovation-catalog-queries')>()),
  useRenovationCatalog: () => ({ groups: [], all: [] }),
}));
vi.mock('../../components/doc-attachments/DocAttachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/doc-attachments/DocAttachments')>()),
  DocAttachments: () => null,
}));
vi.mock('./renovationQuotationChrome', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./renovationQuotationChrome')>()),
  QuotationActions: () => null,
  QuotationNotices: () => null,
}));

import { QuotationCards, QuotationFormTotals } from './renovationQuotationChrome';
import { RenovationQuotationDetail } from './RenovationQuotationDetail';
import { QuotationDrawer } from '../renovation/QuotationsList';
import { quotationPrintItems } from './renovationQuotationPrint';
import { discountFields, grossSen, sectionsFromForm, type QuoteFormLine } from './renovationQuotationForm';

/* The walker's quotation: RM 1,050 with RM 175 off, RM 250 more, and RM 100 off the whole quotation (a Discount line on
   the form). RM 1,125 after the lines' own discounts, RM 1,025 to pay. */
const formLines: QuoteFormLine[] = [
  { rid: 'r1', itemCode: 'RN-CAB', description: 'Kitchen cabinet', uom: 'UNIT', qty: 1, unitPriceSen: 105_000, discountSen: 17_500, unitCostSen: 0, remark: '', variants: {} },
  { rid: 'r2', itemCode: 'RN-PNT', description: 'Painting', uom: 'UNIT', qty: 1, unitPriceSen: 25_000, discountSen: 0, unitCostSen: 0, remark: '', variants: {} },
  { rid: 'r3', itemCode: 'RENO-DISCOUNT', description: 'Discount', uom: 'LOT', qty: 1, unitPriceSen: 10_000, discountSen: 0, unitCostSen: 0, remark: '', variants: {} },
];
/* A saved line, with the amount after its discount as the server sends it (netSen). */
const saved = (l: QuoteFormLine, netSen: number): DocLine => ({
  kind: 'ITEM', room: 'Kitchen', itemCode: l.itemCode, description: l.description, qty: l.qty, measure: null, measureUom: null, uom: l.uom,
  unitPriceSen: l.unitPriceSen, listPriceSen: null, isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: null, unitCostSen: 0,
  stageCode: null, pageBreakBefore: false, netSen, ...discountFields(grossSen(l.qty, l.unitPriceSen), l.discountSen),
});
const [cabinet, painting] = formLines as [QuoteFormLine, QuoteFormLine, QuoteFormLine];
const savedSections: DocSection[] = [{ heading: 'Kitchen', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [saved(cabinet, 87_500), saved(painting, 25_000)] }];
const header: DocHeader = {
  printFormat: 'AMOUNT', attention: '', customerName: 'Mr Tango', building: 'Ava', unitNo: 'A-1', preparedBy: '', docDate: '2026-12-20',
  lastAmended: null, validUntil: null, intro: null, termsNote: '', termTemplateId: null, docDiscountSen: 10_000, docDiscountLabel: '', promoLines: [],
};
const view: QuotationView = {
  quotation: {
    id: 'q-1', quoteNo: 'QT-2612-0001', projectId: null, brandId: null, status: 'DRAFT', currentRev: 1, acceptedRev: null, convertedSoDocNo: null,
    lockedAt: null, templateId: null, version: 3, createdAt: '2026-12-20T00:00:00Z',
  },
  revisions: [{ revNo: 1, docNo: 'QT-2612-0001', frozenAt: null, createdAt: '2026-12-20T00:00:00Z' }],
  revision: {
    id: 'rev-1', revNo: 1, docNo: 'QT-2612-0001', frozenAt: null, header, sections: savedSections, instalments: [],
    totals: { listSen: 130_000, netSen: 112_500, docDiscountSen: 10_000, finalSen: 102_500, totalDiscountSen: 27_500, overriddenLines: 0 },
  },
  editable: true,
};
const listRow: QuotationListRow = {
  ...view.quotation, docNo: 'QT-2612-0001', customerName: 'Mr Tango', building: 'Ava', unitNo: 'A-1', docDate: '2026-12-20', printFormat: 'AMOUNT',
  totalSen: 102_500, projectCode: null, brandName: null,
};

const WANT = { subtotal: 'RM 1,125.00', note: 'Includes line discounts of RM 175.00', totalDiscount: 'RM 100.00', total: 'RM 1,025.00' };
/** "RM 1,125.00", "1,125.00" and "- RM 100.00" all read 1,125.00 / 100.00. */
const figure = (text: string | null | undefined) => (text ?? '').replace(/[^\d.,]/g, '');

afterEach(() => {
  cleanup();
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
});

const withProviders = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>
);

/** The three figures and the note a screen shows, read off its rows. */
function screenFigures(box: HTMLElement) {
  const amountAfter = (label: string) => figure(within(box).getAllByText(label).map((n) => n.parentElement?.textContent).find((t) => t?.includes('RM'))?.replace(label, ''));
  return {
    subtotal: amountAfter('Subtotal'),
    note: within(box).queryByText(/^Includes line discounts of /)?.textContent ?? null,
    totalDiscount: amountAfter('Total discount'),
    total: amountAfter('Total'),
  };
}
const SCREEN = { subtotal: figure(WANT.subtotal), note: WANT.note, totalDiscount: figure(WANT.totalDiscount), total: figure(WANT.total) };

describe('one quotation, the same totals on every screen and on the PDF', () => {
  it('the new form', () => {
    const sections = sectionsFromForm(['Kitchen'], formLines, { r1: 'Kitchen', r2: 'Kitchen', r3: 'Kitchen' }, { lines: {}, openedDiscountSen: {}, rooms: {} });
    const { container } = render(<QuotationFormTotals sections={sections} />);
    expect(screenFigures(container)).toEqual(SCREEN);
  });

  it('the edit form', () => {
    const { container } = render(withProviders(
      <QuotationCards view={view} canQuote editable sections={savedSections} header={header} onHeader={() => {}} instalments={[]} onInstalments={() => {}} brandId={null} />,
    ));
    expect(screenFigures(within(container).getByText('Totals').closest('section') ?? container)).toEqual(SCREEN);
  });

  it('the saved quotation', () => {
    h.view = view;
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/scm/renovation/quotations/q-1']}>
          <Routes><Route path="/scm/renovation/quotations/:id" element={<RenovationQuotationDetail />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screenFigures(within(container).getByText('Quotation total').parentElement as HTMLElement)).toEqual(SCREEN);
  });

  it('the quick view from the list', () => {
    h.view = view;
    const { baseElement } = render(withProviders(<QuotationDrawer row={listRow} onClose={() => {}} />));
    const drawer = within(baseElement).getByLabelText('Quotation QT-2612-0001');
    expect(screenFigures(drawer)).toEqual(SCREEN);
    expect(within(drawer).queryByText(/List price|Discounts$/)).toBeNull();
  });

  it('the PDF prints the same Subtotal, Total discount and Total, with the RM 175 in its Discount column', async () => {
    setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
    const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
      import('jspdf'), import('jspdf-autotable'), import('../../vendor/scm/lib/sales-order-pdf'),
    ]);
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const drawn: string[] = [];
    const original = doc.text.bind(doc);
    vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
      const [value] = args;
      for (const line of Array.isArray(value) ? value.map(String) : [String(value)]) drawn.push(line.trim());
      return original(...args);
    }) as typeof doc.text);
    const { items, totalSen } = quotationPrintItems(savedSections, header);
    await renderSalesOrderInto(doc, autoTable, {
      doc_no: 'QT-2612-0001', so_date: '2026-12-20', status: 'DRAFT', debtor_code: null, debtor_name: 'Mr Tango', agent: null,
      branding: null, venue: null, ref: null, po_doc_no: null, phone: null, address1: null, address2: null, address3: null, address4: null,
      mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0, local_total_sen: totalSen, line_count: items.length,
      currency: 'MYR', note: null, paid_sen_total: 0,
    }, items, [], [], { quotation: true });
    /* Each totals row is its label, then its amount. */
    const after = (label: string) => figure(drawn[drawn.lastIndexOf(label) + 1]);
    expect({ subtotal: after('Subtotal'), totalDiscount: after('Total discount'), total: after('TOTAL') })
      .toEqual({ subtotal: SCREEN.subtotal, totalDiscount: SCREEN.totalDiscount, total: SCREEN.total });
    /* The screens' note is the PDF's Discount column added up. */
    const lineDiscountSen = items.filter((it) => it.item_code !== 'RENO-DISCOUNT').reduce((sum, it) => sum + it.discount_sen, 0);
    expect(lineDiscountSen).toBe(17_500);
    expect(drawn.map(figure)).toContain('175.00');
  });
});
