import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PO_LINE_IMPORT_FIELDS } from './po-line-import';

describe('the two copies of po-line-import are the same file', () => {
  const norm = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

  test('backend/src/scm/lib/po-line-import.ts is byte-identical to this one', () => {
    expect(norm('../backend/src/scm/lib/po-line-import.ts')).toBe(norm('src/vendor/scm/lib/po-line-import.ts'));
  });

  test('this pin is not vacuous — both files are real and carry the mapping', () => {
    for (const p of ['src/vendor/scm/lib/po-line-import.ts', '../backend/src/scm/lib/po-line-import.ts']) {
      const t = norm(p);
      expect(t.length).toBeGreaterThan(1000);
      expect(t).toContain('PO_LINE_IMPORT_FIELDS');
      expect(t).toContain('PO_ESTIMATE_DELIVERY_DATE_FIELDS');
    }
    expect(PO_LINE_IMPORT_FIELDS.map((f) => f.header)).toEqual([
      'Delivery Date', 'Estimate Delivery Date', 'Supplier Delivery Date 2', 'Supplier Delivery Date 3',
      'Item Description 2', 'Remarks',
    ]);
  });
});
