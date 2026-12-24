import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as soFormValidate from './so-form-validate';

const read = (rel: string): string =>
  readFileSync(resolve(process.cwd(), rel), 'utf8');

const desktopSource = read('src/pages/scm-v2/SalesOrderNew.tsx');
const mobileSource = read('src/mobile/MobileNewSO.tsx');
const guidedSource = read('src/pages/scm-v2/SalesOrderNewGuided.tsx');
const fromProductsSource = read('src/pages/scm-v2/SalesOrderNewFromProducts.tsx');
const tableSource = read('src/vendor/scm/components/PaymentsTable.tsx');

const sliceFrom = (source: string, startAnchor: string, endAnchor: string): string => {
  const start = source.indexOf(startAnchor);
  expect(start, `anchor not found: ${startAnchor}`).toBeGreaterThan(-1);
  const end = source.indexOf(endAnchor, start + startAnchor.length);
  expect(end, `anchor not found after ${startAnchor}: ${endAnchor}`).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe('the shared save-guard layer carries no slip rule', () => {
  test('soSliplessPaymentError is gone, not neutered', () => {
    expect('soSliplessPaymentError' in soFormValidate).toBe(false);
  });

  test('no create surface calls one — all four move together', () => {
    for (const [name, source] of [
      ['SalesOrderNew', desktopSource],
      ['MobileNewSO', mobileSource],
      ['SalesOrderNewGuided', guidedSource],
      ['SalesOrderNewFromProducts', fromProductsSource],
    ] as const) {
      expect(source, `${name} still references a slipless guard`)
        .not.toContain('soSliplessPaymentError');
    }
  });

  test('the guards that did NOT change are still shared — no surface diverges', () => {
    for (const source of [desktopSource, mobileSource, guidedSource, fromProductsSource]) {
      expect(source).toContain('/mfg-sales-orders/validate');
    }
  });
});

describe('mobile: a slip-less payment is POSTED, not dropped', () => {
  const recorder = () =>
    sliceFrom(mobileSource, 'async function recordNewPayments(', 'if (failed > 0) {');

  test('the filter is the amount, and only the amount', () => {
    expect(recorder()).toContain('const rows = pays.filter((p) => toSen(p.amount) > 0);');
  });

  test('it never filters on the slip again (the money bug)', () => {
    expect(recorder()).not.toMatch(/p\.slipSession\s*&&/);
  });

  test('a slip that IS attached still rides along', () => {
    expect(recorder()).toContain('uploadSessionId: p.slipSession || null,');
  });

  test('the create-time deposit gate counts every row the recorder will post', () => {
    const body = sliceFrom(mobileSource, 'pendingDepositSen: (() => {', 'items,');
    expect(body).toContain('.filter((p) => toSen(p.amount) > 0)');
    expect(body).not.toContain('p.slipSession');
  });

  test('the payment card no longer calls a slip-less row "planned"', () => {
    expect(mobileSource).not.toContain('Planned —');
    expect(mobileSource).not.toContain('Each payment needs a slip to be recorded');
    expect(mobileSource).toContain('A slip is optional');
  });
});

describe('desktop: a slip-less payment is POSTED, not dropped', () => {
  test('the rows to post are chosen on amount (receipt-backed rows go their own way)', () => {
    expect(desktopSource).toContain(
      'const paymentIntents = () => paymentDrafts.filter((d) => d.amountSen > 0 && !d.receiptImageKey);',
    );
  });

  test('the flush sends the session as-is — null when there is none', () => {
    const flush = sliceFrom(
      desktopSource, 'const flushPaymentDrafts =', 'const results:',
    );
    expect(flush).toContain('uploadSessionId: d.slipUploadSessionId,');
    expect(flush).not.toMatch(/\.filter\([^)]*slipUploadSessionId/);
  });

  test('the create-time deposit gate counts exactly the rows the flush will post', () => {
    expect(desktopSource).toContain('const pendingDepositSen = paymentIntents()');
    const gate = sliceFrom(
      desktopSource, 'const pendingDepositSen = paymentIntents()', 'create.mutate(',
    );
    expect(gate).not.toContain('slipUploadSessionId');
  });
});

describe('the OCR / Scan-Order receipt still rides along automatically', () => {
  test('a scanned receipt is still recorded through the create body, once', () => {
    expect(desktopSource).toContain(
      '(d) => d.amountSen > 0 && Boolean(d.receiptImageKey),',
    );
    expect(desktopSource).toContain('receiptImageKey: scanReceiptImageKey || undefined,');
    expect(desktopSource).toContain('!d.receiptImageKey');
  });

  test('a scanned row is still TAGGED with the receipt key when the modal seeds it', () => {
    const seed = sliceFrom(
      desktopSource, 'if (payload.payment?.methodValue) {', 'const lineMeta:',
    );
    expect(seed).toContain('receiptImageKey:        payload.receiptImageKey');
  });

  test('the PaymentsTable draft row still carries the scanned key', () => {
    expect(tableSource).toContain('receiptImageKey?:         string;');
  });
});

describe('the UI stops marking the slip required', () => {
  test('no SlipUploadField on the SO payments table is required-marked', () => {
    const uploaders = tableSource.match(/<SlipUploadField[\s\S]{0,120}?required[^\n]*/g) ?? [];
    expect(uploaders.length).toBeGreaterThan(0);
    for (const u of uploaders) expect(u).toContain('required={false}');
  });

  test('the bare `required` prop is gone from every callsite', () => {
    expect(tableSource).not.toMatch(/\n\s+required\n/);
  });
});
