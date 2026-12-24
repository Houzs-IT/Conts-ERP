import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  DEFAULT_BRANDING,
  clearBrandingLogoCache,
  setBrandingCache,
} from '../../../lib/branding';

import { statusLabel, statusVocabulary, type StatusDocType } from './status-pill';

type JsPdf = import('jspdf').jsPDF;

type TextDraw = { text: string; x: number; y: number };

function captureTextDraws(doc: JsPdf): TextDraw[] {
  const draws: TextDraw[] = [];
  const original = doc.text.bind(doc);
  vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
    const [value, x, y] = args;
    if (typeof x === 'number' && typeof y === 'number') {
      const lines = Array.isArray(value) ? value.map(String) : [String(value)];
      for (const line of lines) draws.push({ text: line.trim(), x, y });
    }
    return original(...args);
  }) as typeof doc.text);
  return draws;
}

function printedStatus(draws: TextDraw[]): string {
  const labels = draws.filter((d) => d.text === 'Status');
  if (labels.length !== 1) {
    throw new Error(
      `expected exactly ONE "Status" label to be drawn, saw ${labels.length}. `
      + `Drawn: ${draws.map((d) => d.text).join(' | ')}`,
    );
  }
  const label = labels[0];
  const right = draws.filter((d) => d.y === label.y && d.x > label.x && d.text.length > 0);
  if (right.length !== 1) {
    throw new Error(
      `expected exactly ONE value drawn to the right of "Status" on its baseline, saw `
      + `${right.length}: ${right.map((d) => `${d.text}@${d.x}`).join(' | ')}`,
    );
  }
  const raw = right[0].text;
  return raw.startsWith(':') ? raw.slice(1).trim() : raw;
}

const setUpBranding = () => setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');

afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type PrintedDoc = {
  docType: StatusDocType;
  title: string;
  uppercaseChip?: true;
  render: (status: string) => Promise<string>;
};

async function newDoc() {
  setUpBranding();
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  return { doc, autoTable, draws: captureTextDraws(doc) };
}

const PRINTED_DOCS: PrintedDoc[] = [
  {
    docType: 'dr',
    title: 'Delivery Return',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderDeliveryReturnInto } = await import('./delivery-return-pdf');
      await renderDeliveryReturnInto(doc, autoTable, {
        return_number: 'HC-DR-2608-001', status, return_date: '2026-08-20',
        debtor_code: 'C-1', debtor_name: 'Test Sdn Bhd', reason: null,
        refund_sen: 0, notes: null, delivery_order_id: null, sales_invoice_id: null,
      }, [
        { item_code: 'DR-A', description: 'Bedframe', qty_returned: 1, condition: null, unit_price_sen: 0, refund_sen: 0 },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'grn',
    title: 'Goods Received Note',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderGrnInto } = await import('./grn-pdf');
      await renderGrnInto(doc, autoTable, {
        grn_number: 'HC-GRN-2608-001', status, received_at: '2026-08-20',
        delivery_note_ref: null, notes: null, posted_at: null, supplier_id: null,
        supplier: { code: 'S-1', name: 'Supplier Sdn Bhd' },
      }, [
        { item_code: 'GR-A', material_name: 'Foam', qty_received: 1, qty_accepted: 1, qty_rejected: 0, rejection_reason: null, unit_price_sen: 0, supplier_sku: 'S-A' },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'pi',
    title: 'Purchase Invoice',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderPurchaseInvoiceInto } = await import('./purchase-invoice-pdf');
      await renderPurchaseInvoiceInto(doc, autoTable, {
        invoice_number: 'HC-PI-2608-001', supplier_invoice_ref: null, status,
        invoice_date: '2026-08-20', due_date: null, currency: 'MYR',
        subtotal_sen: 0, tax_sen: 0, total_sen: 0, paid_sen: 0, notes: null,
        supplier_id: null, supplier: { code: 'S-1', name: 'Supplier Sdn Bhd' },
      }, [
        { item_code: 'PI-A', material_name: 'Foam', qty: 1, unit_price_sen: 0, line_total_sen: 0, supplier_sku: 'S-A' },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'pr',
    title: 'Purchase Return',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderPurchaseReturnInto } = await import('./purchase-return-pdf');
      await renderPurchaseReturnInto(doc, autoTable, {
        return_number: 'HC-PR-2608-001', status, return_date: '2026-08-20',
        reason: null, refund_sen: 0, credit_note_ref: null, notes: null,
        supplier_id: null, supplier: { code: 'S-1', name: 'Supplier Sdn Bhd' },
      }, [
        { item_code: 'PR-A', material_name: 'Foam', qty_returned: 1, unit_price_sen: 0, line_refund_sen: 0, reason: null, supplier_sku: 'S-A' },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'si',
    title: 'Sales Invoice',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderSalesInvoiceInto } = await import('./sales-invoice-pdf');
      await renderSalesInvoiceInto(doc, autoTable, {
        invoice_number: 'HC-SI-2608-001', status, so_doc_no: 'HC-SO-2608-001',
        debtor_code: 'C-1', debtor_name: 'Test Sdn Bhd', invoice_date: '2026-08-20',
        due_date: null, currency: 'MYR', subtotal_sen: 0, discount_sen: 0,
        tax_sen: 0, total_sen: 0, paid_sen: 0, notes: null,
        address1: '1 Jalan Test', city: 'Seri Kembangan', state: 'Selangor', postcode: '43300',
      }, [
        { item_code: 'SI-A', description: 'Bedframe', qty: 1, unit_price_sen: 0, line_total_sen: 0 },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'so',
    title: 'Sales Order',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderSalesOrderInto } = await import('./sales-order-pdf');
      await renderSalesOrderInto(doc, autoTable, {
        doc_no: 'HC-SO-2608-001', so_date: '2026-08-20', status,
        debtor_code: 'C-1', debtor_name: 'Test Sdn Bhd', agent: null,
        branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
        address1: '1 Jalan Test', address2: null, address3: null, address4: null,
        mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
        local_total_sen: 0, line_count: 1, currency: 'MYR', note: null, paid_sen_total: 0,
      }, [
        { id: 'i-1', item_group: 'BEDFRAME', item_code: 'SO-A', description: 'Bedframe', uom: 'UNIT', qty: 1, unit_price_sen: 0, discount_sen: 0, total_sen: 0, variants: null },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'stockTake',
    title: 'Stock Take',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderStockTakeInto } = await import('./stock-take-pdf');
      await renderStockTakeInto(doc, autoTable, {
        take_no: 'HC-STK-2608-001', status, take_date: '2026-08-20',
        scope_type: 'WAREHOUSE', scope_value: null, notes: null,
        posted_at: null, cancelled_at: null,
      }, [
        { item_code: 'STK-A', product_name: 'Bedframe', system_qty: 1, counted_qty: 1, variance: 0 },
      ]);
      return printedStatus(draws);
    },
  },
  {
    docType: 'stockTransfer',
    title: 'Stock Transfer',
    render: async (status) => {
      const { doc, autoTable, draws } = await newDoc();
      const { renderStockTransferInto } = await import('./stock-transfer-pdf');
      await renderStockTransferInto(doc, autoTable, {
        transfer_no: 'HC-ST-2608-001', status, transfer_date: '2026-08-20',
        notes: null, posted_at: null, cancelled_at: null,
        from_warehouse_id: null, to_warehouse_id: null,
        from_warehouse: { code: 'WH-BLK', name: 'Balakong' },
        to_warehouse: { code: 'WH-KL', name: 'KL' },
      }, [
        { item_code: 'ST-A', product_name: 'Bedframe', qty: 1, notes: null, variant_key: '' },
      ]);
      return printedStatus(draws);
    },
  },
];

describe('the harness itself', () => {
  test('every printed document has a non-empty vocabulary to check', () => {
    expect(PRINTED_DOCS.length).toBe(8);
    for (const d of PRINTED_DOCS) {
      expect(statusVocabulary(d.docType).length, d.title).toBeGreaterThan(1);
    }
  });

  test('printedStatus reads the drawn word, not the expected one', async () => {
    const d = PRINTED_DOCS[0];
    const printed = await d.render('SOME_LEGACY_VALUE');
    expect(printed).toBe(d.uppercaseChip ? 'SOME LEGACY VALUE' : 'Some Legacy Value');
  });
});

describe('a printed document states the status the screen states', () => {
  for (const d of PRINTED_DOCS) {
    for (const status of statusVocabulary(d.docType)) {
      test(`${d.title}: stored ${status}`, async () => {
        const printed = await d.render(status);
        const canonical = statusLabel(d.docType, status);
        const expected = d.uppercaseChip ? canonical.toUpperCase() : canonical;
        expect(printed).toBe(expected);
      });
    }
  }
});

describe('the delivery order trap the owner was holding', () => {
  test('the delivery order prints no Status row at all', async () => {
    const { doc, autoTable, draws } = await newDoc();
    const { renderDeliveryOrderInto } = await import('./delivery-order-pdf');
    await renderDeliveryOrderInto(doc, autoTable, {
      do_number: 'HC-DO-2608-001', status: 'DISPATCHED', do_date: '2026-08-20',
      so_doc_no: 'HC-SO-2608-001', debtor_code: 'C-1', debtor_name: 'Test Sdn Bhd',
      expected_delivery_at: '2026-08-22', dispatched_at: null, signed_at: null,
      delivered_at: null, driver_name: null, vehicle: null,
      address1: '1 Jalan Test', address2: null, city: 'Seri Kembangan',
      state: 'Selangor', postcode: '43300', phone: null, notes: null,
      m3_total_milli: null,
    }, [
      { item_code: 'DO-A', description: 'Bedframe', qty: 1, m3_milli: null, unit_price_sen: 0 },
    ]);
    expect(draws.some((d) => d.text === 'Status')).toBe(false);
    expect(draws.some((d) => d.text === 'Loaded')).toBe(false);
  });

  test('every document\'s confirm step prints the word its screen shows', async () => {
    const CONFIRM_STEP: Array<[StatusDocType, string]> = [
      ['grn', 'POSTED'], ['pi', 'POSTED'], ['pr', 'POSTED'],
      ['si', 'SENT'], ['so', 'CONFIRMED'],
      ['stockTake', 'POSTED'], ['stockTransfer', 'POSTED'],
    ];
    for (const [docType, stored] of CONFIRM_STEP) {
      const d = PRINTED_DOCS.find((x) => x.docType === docType)!;
      const onScreen = statusLabel(docType, stored).toUpperCase();
      expect((await d.render(stored)).toUpperCase(), `${d.title} ${stored}`).toBe(onScreen);
    }
  });

  test('five documents print Submitted; the three he did not name print Confirmed', async () => {
    const SUBMITTED: Array<[StatusDocType, string]> = [
      ['grn', 'POSTED'], ['pi', 'POSTED'], ['si', 'SENT'], ['so', 'CONFIRMED'],
    ];
    for (const [docType, stored] of SUBMITTED) {
      const d = PRINTED_DOCS.find((x) => x.docType === docType)!;
      expect((await d.render(stored)).toUpperCase(), `${d.title} ${stored}`).toBe('SUBMITTED');
    }
    const STILL_CONFIRMED: Array<[StatusDocType, string]> = [
      ['pr', 'POSTED'], ['stockTake', 'POSTED'], ['stockTransfer', 'POSTED'],
    ];
    for (const [docType, stored] of STILL_CONFIRMED) {
      const d = PRINTED_DOCS.find((x) => x.docType === docType)!;
      expect((await d.render(stored)).toUpperCase(), `${d.title} ${stored}`).toBe('CONFIRMED');
    }
  });
});

describe('no PDF generator hand-rolls a status label', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const GENERATORS = readdirSync(HERE)
    .filter((f) => f.endsWith('-pdf.ts') && !f.endsWith('.test.ts'))
    .sort();

  const HAND_ROLLED = [
    /\.status[^;]{0,80}?replace\(\/_\/g/s,
    /titleCase\(\s*[A-Za-z_$][\w$]*\.status/s,
  ];

  test('the matcher fires on the code this change removed', () => {
    const REMOVED = [
      `  const statusText = header.status.replace(/_/g, ' ').toLowerCase().replace(/\\b\\w/g, (c) => c.toUpperCase());`,
      `      value: header.status\n        ? header.status.replace(/_/g, ' ').toLowerCase().replace(/\\b\\w/g, (c) => c.toUpperCase())\n        : null,`,
      `        ['Status', titleCase(header.status)],`,
    ];
    for (const line of REMOVED) {
      expect(HAND_ROLLED.some((re) => re.test(line)), line).toBe(true);
    }
  });

  test('the matcher does not fire on what a fixed generator contains', () => {
    for (const line of [
      `  const statusText = statusLabel('grn', header.status);`,
      `        ['Status', statusLabel('stockTake', header.status)],`,
      `  const label = (f: string) => f.replace(/_/g, ' ');`,
    ]) {
      expect(HAND_ROLLED.some((re) => re.test(line)), line).toBe(false);
    }
  });

  test('every generator in this directory is clean', () => {
    expect(GENERATORS.length).toBeGreaterThan(9);
    for (const file of GENERATORS) {
      const src = readFileSync(join(HERE, file), 'utf8');
      for (const re of HAND_ROLLED) {
        expect(re.test(src), `${file} hand-rolls a status label — use statusLabel(docType, status)`).toBe(false);
      }
    }
  });
});
