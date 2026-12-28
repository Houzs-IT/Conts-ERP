/* A history row is one sentence a person would say (card W-E, 26 Dec 2026). The walk found "Lee Wei Siang performed
   Cancelled purchase order", twice for one click (W3-36), and "performed Created voucher" (W5-19). */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AuditHistoryPanel } from './AuditHistoryPanel';
import { auditActionSentence, type AuditLabelDictionary, type AuditLogEntry } from './audit-labels';
import { historyRows, realChanges } from './audit-rows';
import { SO_AUDIT_LABELS } from '../../pages/scm/so-audit-labels';
import {
  DELIVERY_ORDER_AUDIT_LABELS, PRODUCTION_ORDER_AUDIT_LABELS, PURCHASE_INVOICE_AUDIT_LABELS, PURCHASE_ORDER_AUDIT_LABELS,
  SALES_INVOICE_AUDIT_LABELS,
} from '../../pages/scm/document-audit-labels';
import {
  AP_INVOICE_AUDIT_LABELS, GRN_AUDIT_LABELS, JOURNAL_ENTRY_AUDIT_LABELS, PAYMENT_VOUCHER_AUDIT_LABELS, SKU_AUDIT_LABELS, STOCK_ADJUSTMENT_AUDIT_LABELS, STOCK_TAKE_AUDIT_LABELS,
  STOCK_TRANSFER_AUDIT_LABELS,
} from '../../pages/scm/entity-audit-labels';

afterEach(cleanup);

/* The engine root, found by walking up: the suite runs from engine/frontend in CI and from the repo root locally. */
const engineRoot = (): string => {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(resolve(dir, 'frontend/src')) && existsSync(resolve(dir, 'backend/src'))) return dir;
    if (existsSync(resolve(dir, 'engine/frontend/src'))) return resolve(dir, 'engine');
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`engine root not found above ${process.cwd()}`);
};
const ROOT = engineRoot();

const DICTIONARIES: Record<string, AuditLabelDictionary> = {
  SO: SO_AUDIT_LABELS, PO: PURCHASE_ORDER_AUDIT_LABELS, PRODUCTION: PRODUCTION_ORDER_AUDIT_LABELS,
  PI: PURCHASE_INVOICE_AUDIT_LABELS, SI: SALES_INVOICE_AUDIT_LABELS, DO: DELIVERY_ORDER_AUDIT_LABELS,
  PV: PAYMENT_VOUCHER_AUDIT_LABELS, GRN: GRN_AUDIT_LABELS, STOCK_TAKE: STOCK_TAKE_AUDIT_LABELS,
  STOCK_TRANSFER: STOCK_TRANSFER_AUDIT_LABELS, STOCK_ADJUSTMENT: STOCK_ADJUSTMENT_AUDIT_LABELS, SKU: SKU_AUDIT_LABELS,
  AP_INVOICE: AP_INVOICE_AUDIT_LABELS, JOURNAL: JOURNAL_ENTRY_AUDIT_LABELS,
};

/* The verbs the server may write on any document's log (backend scm/lib/entity-audit.ts AUDIT_ACTIONS), read from the
   source so a verb added there without words fails here. */
const serverActions = (): string[] => {
  const text = readFileSync(join(ROOT, 'backend/src/scm/lib/entity-audit.ts'), 'utf8');
  const list = /export const AUDIT_ACTIONS = \[([^\]]+)\]/.exec(text)?.[1] ?? '';
  return [...list.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]!);
};

/* Order-log keys written outside the typed union (cancel requests, change requests, renovation). */
const ORDER_ACTIONS = [
  'UPDATE', 'CANCEL_SUBMIT_FOR_APPROVAL', 'CANCEL_APPROVE', 'CANCEL_REJECT', 'CANCEL_WITHDRAW_FROM_APPROVAL', 'CANCEL_CANCEL',
  'AMENDMENT_REQUESTED', 'AMENDMENT_SENT', 'AMENDMENT_SUPPLIER_CONFIRMED', 'AMENDMENT_PO_APPROVED', 'AMENDMENT_SO_APPROVED',
  'AMENDMENT_PO_REVISED', 'AMENDMENT_PO_FOLLOWUP_RAISED', 'AMENDMENT_REJECTED', 'AMENDMENT_WITHDRAWN',
  'AMENDMENT_LANE_CHANGED', 'AMENDMENT_LANE_FLAGGED', 'VO_CREATE', 'VO_STATUS', 'VO_APPLY', 'CREDIT_CONTRACT',
  'turned_into_contract',
];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const CODE = /\b[A-Z]{2,}_[A-Z_]{2,}\b/;

const entry = (over: Partial<AuditLogEntry>): AuditLogEntry => ({
  id: '1', action: 'CREATE', actor_name_snapshot: 'Lee Wei Siang', field_changes: [], source: null, note: null,
  created_at: '2026-12-25T02:00:00.000Z', ...over,
});

const drawer = (entries: AuditLogEntry[], labels: AuditLabelDictionary) =>
  render(<AuditHistoryPanel recordLabel="TC-PO-2612-001" entityName="Purchase order" entries={entries} labels={labels} error={null} onClose={() => {}} />);

describe('every history row reads as one sentence', () => {
  it('no screen puts the word "performed" between a name and what they did', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
    const hits = walk(join(ROOT, 'frontend/src')).filter((f) => /['"`]\s*performed\s*['"`]/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it.each(Object.entries(DICTIONARIES))('the %s history words every action it can be sent', (name, dict) => {
    const sent = name === 'SO' ? ORDER_ACTIONS : serverActions();
    expect(sent.length).toBeGreaterThan(10);
    for (const action of [...new Set([...Object.keys(dict.actions), ...sent])]) {
      const s = auditActionSentence(action, dict);
      expect(s, action).not.toMatch(/^recorded:/);
      expect(s, action).toMatch(/^[a-z]/);
      expect(s, action).not.toMatch(CODE);
    }
  });

  it('a key nobody has worded still reads as words, never as the code', () => {
    expect(auditActionSentence('AMENDMENT_CMD_SEND', SO_AUDIT_LABELS)).toBe('recorded: Amendment cmd send');
  });

  it('the drawer line is the name and the words, with no "performed", code or id', () => {
    drawer([entry({ action: 'CANCEL', note: 'Cancellation: supplier cannot deliver', id: '2' }), entry({ action: 'CREATE', created_at: '2026-12-24T02:00:00.000Z' })], PURCHASE_ORDER_AUDIT_LABELS);
    const dialog = screen.getByRole('dialog', { name: /purchase order history/i });
    expect(dialog.textContent).toContain('Lee Wei Siang cancelled this purchase order');
    expect(dialog.textContent).toContain('Lee Wei Siang created this purchase order');
    expect(dialog.textContent).not.toMatch(/performed/);
    expect(dialog.textContent).not.toMatch(UUID);
    expect(dialog.textContent).not.toMatch(CODE);
  });

  it('a row with no person says "Someone", not "(unknown)"', () => {
    drawer([entry({ actor_name_snapshot: null, action: 'RECOUNT_FAILED' })], DELIVERY_ORDER_AUDIT_LABELS);
    expect(screen.getByRole('dialog').textContent).toContain('Someone saved a change the stock count did not follow');
  });
});

describe('one click is one row', () => {
  it('folds the PO cancel the server writes twice (status change, then the reason) into one row (W3-36)', () => {
    const rows = historyRows([
      entry({ id: 'a', action: 'CANCEL', note: 'Cancellation: supplier cannot deliver', created_at: '2026-12-25T02:00:00.400Z' }),
      entry({ id: 'b', action: 'CANCEL', created_at: '2026-12-25T02:00:00.100Z',
        field_changes: [{ field: 'status', from: 'SUBMITTED', to: 'CANCELLED' }, { field: 'totalSen', from: null, to: 12000 }] }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.note).toBe('Cancellation: supplier cannot deliver');
    expect(rows[0]!.field_changes).toHaveLength(2);
  });

  it('keeps apart rows that say different things: one per edited line', () => {
    const rows = historyRows([
      entry({ id: 'a', action: 'UPDATE', note: 'Line edited: A', field_changes: [{ field: 'qty', from: 1, to: 2 }] }),
      entry({ id: 'b', action: 'UPDATE', note: 'Line edited: B', field_changes: [{ field: 'qty', from: 3, to: 4 }] }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('keeps apart the same action done twice, minutes apart', () => {
    const rows = historyRows([
      entry({ id: 'a', action: 'SEND', created_at: '2026-12-25T02:10:00.000Z' }),
      entry({ id: 'b', action: 'SEND', created_at: '2026-12-25T02:00:00.000Z' }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('drops a change from nothing to nothing, or to what it already was', () => {
    expect(realChanges([
      { field: 'notes', from: null, to: '' }, { field: 'remark', from: undefined, to: null }, { field: 'qty', from: 2, to: 2 },
      { field: 'status', from: 'DRAFT', to: 'SUBMITTED' },
    ])).toEqual([{ field: 'status', from: 'DRAFT', to: 'SUBMITTED' }]);
  });

  it('the drawer counts the rows it shows', () => {
    drawer([
      entry({ id: 'a', action: 'CANCEL', note: 'Cancellation: duplicate order' }),
      entry({ id: 'b', action: 'CANCEL', field_changes: [{ field: 'status', from: 'SUBMITTED', to: 'CANCELLED' }] }),
    ], PURCHASE_ORDER_AUDIT_LABELS);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('(1)');
    expect(dialog.textContent.match(/cancelled this purchase order/g)).toHaveLength(1);
  });
});
