/* The change log that four documents did not have.
 *
 * The backend has recorded PURCHASE_ORDER, PURCHASE_INVOICE, SALES_INVOICE and
 * DELIVERY_ORDER changes into scm.entity_audit_log since the document modules
 * were added. No screen could show them: the type they had to be named with was
 * missing from the frontend's union, and the History button on three of the four
 * navigated to `?tab=history`, a URL parameter nothing reads.
 *
 * These tests pin the two halves of the fix that can go wrong silently:
 * a document that is wired to a drawer it has no vocabulary for, and a label
 * dictionary that quietly loses the keys its backend actually writes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { DOCS, type HistoryDocType } from './DocumentHistoryDrawer';
import { AUDIT_ENTITY_TYPES } from '../../vendor/scm/lib/entity-audit-queries';

const repoFile = (rel: string): string => {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    const candidate = resolve(dir, rel);
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`${rel} not found above ${process.cwd()} — this test must never pass on an empty read`);
};

const DOC_KEYS = Object.keys(DOCS) as HistoryDocType[];
const spec = (key: HistoryDocType) => DOCS[key].labels;

describe('the history drawer registry', () => {
  it('names only entity types the backend actually records', () => {
    for (const key of DOC_KEYS) expect(AUDIT_ENTITY_TYPES).toContain(key);
  });

  it('covers the four documents that had no readable history before 2026-09-13', () => {
    for (const key of ['PURCHASE_ORDER', 'PURCHASE_INVOICE', 'SALES_INVOICE', 'DELIVERY_ORDER']) {
      expect(DOC_KEYS).toContain(key);
    }
  });

  it('gives every document a status vocabulary the StatusPill knows', () => {
    /* A StatusDocType the pill has no map for renders the raw SCREAMING_CASE
       status, which is the shape of the bug this whole change is about: it
       looks like it works. */
    const src = repoFile('frontend/src/vendor/scm/lib/status-pill.ts');
    const maps = /const MAPS: Record<StatusDocType, Record<string, Entry>> = \{([\s\S]*?)\};/.exec(src);
    expect(maps).not.toBeNull();
    const known = [...(maps as RegExpExecArray)[1].matchAll(/([A-Za-z]+):\s*[A-Z_]+/g)].map((m) => m[1]);
    expect(known.length).toBeGreaterThan(5);
    for (const key of DOC_KEYS) expect(known).toContain(DOCS[key].statusDocType);
  });

  it('gives every document a name and a non-empty vocabulary', () => {
    for (const key of DOC_KEYS) {
      const doc = DOCS[key];
      expect(doc.entityName.length).toBeGreaterThan(2);
      expect(Object.keys(doc.labels.actions).length).toBeGreaterThan(3);
      expect(Object.keys(doc.labels.fields).length).toBeGreaterThan(3);
    }
  });

  it('labels `status` on every document, because every document logs a status change', () => {
    for (const key of DOC_KEYS) expect(spec(key).fields.status).toBeTruthy();
  });

  it('renders money keys through the money formatter, not as raw sen', () => {
    /* A money key missing from moneyFields prints RM 1,234.00 as "123400".
       Every document here logs a line total, so every one needs the set. */
    for (const key of DOC_KEYS) {
      const money = spec(key).moneyFields;
      if (!spec(key).fields.lineTotalSen) continue;
      expect(money).toBeDefined();
      expect(money?.has('lineTotalSen')).toBe(true);
      expect(money?.has('unitPriceSen')).toBe(true);
    }
  });
});

describe('the document vocabularies match what their routes write', () => {
  /* Each route diffs through an alias tuple list; the differ emits the CAMEL
     half. A key present in the tuples and absent from the dictionary is not an
     error — it falls back to humaniseKey — but a key the dictionary spells
     DIFFERENTLY from the backend is a label that will never appear, and that is
     invisible on screen. So assert coverage of the header tuples, which are the
     ones staff read most. */
  const camelKeys = (src: string, constName: string): string[] => {
    const block = new RegExp(`const ${constName}[^=]*= \\[([\\s\\S]*?)\\n\\];`).exec(src);
    if (!block) throw new Error(`${constName} not found`);
    return [...block[1].matchAll(/\['([a-zA-Z0-9]+)',/g)].map((m) => m[1]);
  };

  const cases: Array<[HistoryDocType, string, string]> = [
    ['PURCHASE_ORDER', 'backend/src/scm/routes/mfg-purchase-orders.ts', 'PO_AUDIT_FIELDS'],
    ['SALES_INVOICE', 'backend/src/scm/routes/sales-invoices.ts', 'SI_AUDIT_FIELDS'],
    ['PURCHASE_INVOICE', 'backend/src/scm/lib/pi-audit-trail.ts', 'PI_AUDIT_FIELDS'],
    ['DELIVERY_ORDER', 'backend/src/scm/lib/do-audit-fields.ts', 'DO_AUDIT_FIELDS'],
  ];

  for (const [doc, file, constName] of cases) {
    it(`${doc} labels every header field its route diffs`, () => {
      const keys = camelKeys(repoFile(file), constName);
      expect(keys.length).toBeGreaterThan(3);
      const missing = keys.filter((k) => !DOCS[doc].labels.fields[k]);
      expect(missing).toEqual([]);
    });
  }

  /* Conts: an AP invoice and a journal are read before and after instead (backend conts/books-history.ts): the record's
     own fields, and each line's under its number. */
  it('AP_INVOICE and JOURNAL_ENTRY label every field books-history.ts writes, and read its money as money', () => {
    const src = repoFile('backend/src/conts/books-history.ts');
    const keysIn = (block: string | undefined): string[] => [...(block ?? '').matchAll(/(\w+): /g)].map((m) => m[1]!);
    const heads = [...src.matchAll(/head: \{([\s\S]*?)\},\n/g)].map((m) => keysIn(m[1]));
    const line = keysIn(/const shown = [\s\S]*?=> \(\{([\s\S]*?)\n\}\);/.exec(src)?.[1]);
    expect(heads.map((h) => h.length)).toEqual([6, 4]);
    expect(line).toHaveLength(10);
    const written: Array<[HistoryDocType, string[], string[]]> = [
      ['AP_INVOICE', [...heads[0]!, 'supplier', 'jeNo'], ['debitSen', 'creditSen']], ['JOURNAL_ENTRY', heads[1]!, ['amountSen']],
    ];
    for (const [doc, head, notItsOwn] of written) {
      const { fields, fallbackFieldLabel, moneyFields } = DOCS[doc].labels;
      for (const key of [...head, 'status', 'lineCount', 'reversalJeNo']) expect(fields[key], `${doc} ${key}`).toBeTruthy();
      for (const key of line) expect(fallbackFieldLabel?.(`line3.${key}`), `${doc} ${key}`).toMatch(/^Line 3 [a-z ]+$/);
      for (const key of [...head, ...line].filter((k) => k.endsWith('Sen') && !notItsOwn.includes(k))) expect(moneyFields?.has(key), `${doc} ${key}`).toBe(true);
      expect(fallbackFieldLabel?.('anything')).toBeUndefined();
    }
  });
});

describe('where the drawer lies', () => {
  /* It opens from a page and from a pop-out alike. jsdom paints nothing, so the layers are read from their sources. */
  it('over the pop-out a record opens in, under the "are you sure?"', () => {
    const layer = (rel: string, at: RegExp): number => Number(at.exec(repoFile(rel))?.[1]);
    const css = 'frontend/src/components/audit/AuditHistoryPanel.module.css';
    const popOut = layer('frontend/src/vendor/scm/components/Modal.tsx', /zIndex: (\d+)/);
    const beside = layer(css, /\.historyBackdrop \{[^}]*z-index: (\d+)/), drawer = layer(css, /\.historyPanel \{[^}]*z-index: (\d+)/);
    const sure = layer('frontend/src/vendor/scm/components/ConfirmDialog.tsx', /zIndex: (\d+)/);
    expect([popOut, beside, drawer, sure]).toEqual([...[popOut, beside, drawer, sure]].sort((a, b) => a - b));
    expect(new Set([popOut, beside, drawer, sure]).size).toBe(4);
  });
});
