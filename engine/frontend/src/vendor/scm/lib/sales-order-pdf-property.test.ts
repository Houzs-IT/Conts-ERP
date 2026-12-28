import { afterEach, describe, expect, test, vi } from 'vitest';

import { propertyPrintRows } from '../../../pages/projects/renovation/customerPropertyModel';
import { DEFAULT_BRANDING, clearBrandingLogoCache, setBrandingCache } from '../../../lib/branding';
import type { SoPdfOptions } from './sales-order-pdf';

afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
});

async function printedTextByPage(options: SoPdfOptions) {
  setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
  const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./sales-order-pdf'),
  ]);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const drawn: Array<{ text: string; page: number }> = [];
  const drawText = pdf.text.bind(pdf);
  vi.spyOn(pdf, 'text').mockImplementation(((...textArguments: Parameters<typeof pdf.text>) => {
    const page = pdf.getCurrentPageInfo().pageNumber;
    drawn.push({ text: [textArguments[0]].flat().join(' ').trim(), page });
    return drawText(...textArguments);
  }) as typeof pdf.text);
  await renderSalesOrderInto(pdf, autoTable, {
    doc_no: 'TC-QT-PR', so_date: '2026-12-23', status: 'RENO_CONFIRMED',
    debtor_code: 'C-1', debtor_name: 'Test Customer', agent: null,
    branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
    address1: '1 Jalan Test', address2: null, address3: null, address4: null,
    mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
    local_total_sen: 0, line_count: 0, currency: 'MYR', note: null, paid_sen_total: 0,
  }, [], [], [], options);
  return drawn;
}

describe('sales order PDF: property rows', () => {
  test('building, unit and layout print on page 1, property type and size do not', async () => {
    const propertySource = {
      building: 'Sky Residence', unitNo: 'A-12-3', propertyType: 'Condominium', layoutLabel: 'TYPE A BUILD IN',
      bedrooms: '1+1', bathrooms: '1', builtUpSqft: '550', landAreaSqft: '', landSize: '',
    };
    const propertyRows = propertyPrintRows(propertySource);
    const drawn = await printedTextByPage({ quotation: true, propertyRows });
    const firstPageTexts = drawn.filter((entry) => entry.page === 1).map((entry) => entry.text);
    expect(firstPageTexts).toEqual(expect.arrayContaining([
      'Building', 'Sky Residence', 'Unit No.', 'A-12-3',
      'Layout', 'TYPE A BUILD IN (1+1 bed, 1 bath)',
    ]));
    expect(drawn.filter((entry) => /sq ft|Built-up|Property|Condominium/.test(entry.text))).toEqual([]);
  });

  test('a print without property rows has no Building label', async () => {
    const drawn = await printedTextByPage({ quotation: true });
    expect(drawn.map((entry) => entry.text)).not.toContain('Building');
  });
});
