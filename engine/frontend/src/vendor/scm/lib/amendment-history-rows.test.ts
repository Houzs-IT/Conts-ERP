import { describe, expect, it } from 'vitest';
import { poAmendmentHistoryRowOf, soAmendmentHistoryRowOf } from './amendment-history-rows';
import type { AmendmentRow } from './so-amendment-queries';
import type { PoAmendmentRow } from './po-amendment-queries';

const soRow = (overrides: Partial<AmendmentRow>): AmendmentRow => ({
  id: 'so-amendment-1',
  so_doc_no: 'TC-SO-2611-001',
  amendment_no: 3,
  status: 'REQUESTED',
  reason: ' Change fabric ',
  requested_by: 'staff-1',
  created_at: '2026-12-16T06:20:00Z',
  updated_at: null,
  lane: 'LINES',
  ...overrides,
});

const poRow = (overrides: Partial<PoAmendmentRow>): PoAmendmentRow => ({
  id: 'po-amendment-1',
  po_id: 'po-1',
  po_number: 'TC-PO-2611-014',
  amendment_no: 2,
  status: 'APPROVED',
  reason: null,
  requested_by: null,
  created_at: null,
  updated_at: null,
  ...overrides,
});

describe('amendment history rows', () => {
  it('labels a withdrawn SO amendment as Withdrawn, neutral', () => {
    const row = soAmendmentHistoryRowOf(soRow({ status: 'REJECTED', resolution: 'WITHDRAWN' }));
    expect(row).toMatchObject({ statusLabel: 'Withdrawn', statusTone: 'neutral' });
  });

  it('shows the SO desk, trimmed reason and detail path', () => {
    const row = soAmendmentHistoryRowOf(soRow({}));
    expect(row).toMatchObject({
      amendmentNo: '3',
      context: 'Purchaser',
      reason: 'Change fabric',
      statusLabel: 'Requested',
      detailPath: '/scm/amendments/so-amendment-1',
    });
  });

  it('carries the source SO amendment on a PO row', () => {
    const linked = poAmendmentHistoryRowOf(poRow({ source_so_amendment_no: 3 }));
    expect(linked).toMatchObject({
      context: 'SO amendment 3',
      statusLabel: 'Approved',
      detailPath: '/scm/po-amendments/po-amendment-1',
    });
    expect(poAmendmentHistoryRowOf(poRow({})).context).toBeNull();
  });
});
