/* Renovation cost alerts (plan docs/superpowers/plans/2026-11-02-renovation-expected-cost-review.md Task 2; SOP 4.2.1,
   chew 2 Nov 2026). Pinned: the threshold (RM 500 or 5%, the larger); several POs on one line make one alert; a
   cancelled or draft PO does not count; a line with no cost has nothing to go over; a saving needs the line fully
   ordered, at a price; the project level, a PO already in the books counted once; a kept alert stays kept until the
   gap grows by another threshold; a gone condition clears; the HOD email is off by default and sent once per alert
   when on. When the check runs is in reno-cost-review-routes.test.ts. */
import { describe, expect, it, vi } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { alertConditions, DEFAULT_ALERT_SETTINGS, sweepCostAlerts, thresholdSen, type AlertInput } from './reno-cost-alerts';

const S = DEFAULT_ALERT_SETTINGS;

describe('thresholdSen', () => {
  it('is RM 500 or 5% of the budget, the larger', () => {
    expect(thresholdSen(800_000, S)).toBe(50_000);
    expect(thresholdSen(6_500_000, S)).toBe(325_000);
  });
});

const input = (over: Partial<AlertInput> = {}): AlertInput => ({
  projects: [{ soDocNo: 'SO-1', expectedCostSen: 6_500_000, costSpentSen: 0, orderedNotBilledSen: 0, handedOver: false }],
  lines: [{ id: 'k', soDocNo: 'SO-1', qty: 1, costSen: 800_000, description: 'Kitchen cabinet' }],
  poItems: [],
  ...over,
});
const po = (soItemId: string, totalSen: number, qty = 1, live = true) => ({ soItemId, qty, totalSen, live, poNumber: 'PO-1' });

describe('alertConditions', () => {
  it('two POs on one line make one alert', () => {
    expect(alertConditions(input({ poItems: [po('k', 500_000), po('k', 500_000)] }), S)).toEqual([
      { soDocNo: 'SO-1', kind: 'LINE_OVER', soItemId: 'k', budgetSen: 800_000, committedSen: 1_000_000, gapSen: 200_000, label: 'Kitchen cabinet', poNumbers: ['PO-1'] },
    ]);
  });

  it('a cancelled or draft PO does not count', () => {
    expect(alertConditions(input({ poItems: [po('k', 800_000), po('k', 500_000, 1, false)] }), S)).toEqual([]);
  });

  it('inside the threshold is quiet', () => {
    expect(alertConditions(input({ poItems: [po('k', 840_000)] }), S)).toEqual([]);
    expect(alertConditions(input({ poItems: [po('k', 860_000)] }), S).map((c) => c.kind)).toEqual(['LINE_OVER']);
  });

  it('a saving needs the line fully ordered', () => {
    const two = { lines: [{ id: 'k', soDocNo: 'SO-1', qty: 2, costSen: 800_000, description: 'Kitchen cabinet' }] };
    expect(alertConditions(input({ ...two, poItems: [po('k', 600_000, 1)] }), S)).toEqual([]);
    expect(alertConditions(input({ ...two, poItems: [po('k', 600_000, 2)] }), S)).toMatchObject([{ kind: 'LINE_UNDER', gapSen: 200_000 }]);
  });

  it('a line with no cost has nothing to go over (104 false alerts on production, 19 Dec 2026)', () => {
    const lines = [{ id: 'k', soDocNo: 'SO-1', qty: 1, costSen: 0, description: 'Kitchen cabinet' }];
    expect(alertConditions(input({ lines, poItems: [po('k', 900_000)] }), S)).toEqual([]);
    /* One with a cost, however small, does: RM 200 for an item ordered at RM 991.40. */
    expect(alertConditions(input({ lines: [{ ...lines[0]!, costSen: 20_000 }], poItems: [po('k', 99_140)] }), S))
      .toMatchObject([{ kind: 'LINE_OVER', gapSen: 79_140 }]);
  });

  it('a PO line with no price yet is not a saving', () => {
    const two = { lines: [{ id: 'k', soDocNo: 'SO-1', qty: 2, costSen: 800_000, description: 'Kitchen cabinet' }] };
    expect(alertConditions(input({ ...two, poItems: [po('k', 0, 2)] }), S)).toEqual([]);
    expect(alertConditions(input({ ...two, poItems: [po('k', 300_000), po('k', 0)] }), S)).toEqual([]);
    /* All of it priced, and something free on top: that is a saving. */
    expect(alertConditions(input({ ...two, poItems: [po('k', 600_000, 2), po('k', 0)] }), S)).toMatchObject([{ kind: 'LINE_UNDER', gapSen: 200_000 }]);
  });

  it('the project: cost spent and ordered against the expected cost', () => {
    const at = (ordered: number) => alertConditions(input({
      lines: [], projects: [{ soDocNo: 'SO-1', expectedCostSen: 6_500_000, costSpentSen: 5_000_000, orderedNotBilledSen: ordered, handedOver: false }],
    }), S);
    expect(at(1_800_000)).toEqual([]);
    expect(at(1_900_000)).toMatchObject([{ kind: 'PROJECT_OVER', soItemId: null, budgetSen: 6_500_000, committedSen: 6_900_000, gapSen: 400_000 }]);
  });

  it('a handed-over contract raises nothing', () => {
    expect(alertConditions(input({
      projects: [{ soDocNo: 'SO-1', expectedCostSen: 100, costSpentSen: 9_000_000, orderedNotBilledSen: 0, handedOver: true }],
      poItems: [po('k', 2_000_000)],
    }), S)).toEqual([]);
  });
});

/* ── The sweep, against the tables ──────────────────────────────────────── */

const CO = 2;
const SO = 'SO-2611-001';
function world(over: Record<string, Row[]> = {}) {
  return fakeSb({
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-11-01' }],
    accounts: [{ company_id: CO, account_code: '620-0010', account_type: 'EXPENSE' }],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, project_id: 7, doc_date: '2026-11-03', billed_before_golive_sen: 0, golive_cost_sen: null }],
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, status: 'RENO_IN_PROGRESS', project_id: 7 }],
    mfg_sales_order_items: [{ id: 'k', doc_no: SO, company_id: CO, qty: 1, total_sen: 10_000_000, line_cost_sen: 800_000, cancelled: false,
      description: 'Kitchen cabinet', created_at: '2026-11-03T03:00:00Z' },
    /* The rest of the work, not ordered yet: the project as a whole is well inside its expected cost. */
    { id: 'w', doc_no: SO, company_id: CO, qty: 1, total_sen: 0, line_cost_sen: 5_700_000, cancelled: false,
      description: 'Wet works', created_at: '2026-11-03T03:00:00Z' }],
    purchase_orders: [
      { id: 'p1', company_id: CO, project_id: 7, status: 'SUBMITTED', total_sen: 950_000, po_date: '2026-11-05', po_number: 'PO-0123' },
    ],
    purchase_order_items: [{ id: 'i1', company_id: CO, purchase_order_id: 'p1', so_item_id: 'k', qty: 1, line_total_sen: 950_000 }],
    journal_entries: [], journal_entry_lines: [], sales_invoices: [], reno_contract_credits: [], reno_instalment_bills: [], acc_credit_notes: [],
    reno_expected_cost_changes: [], reno_cost_alerts: [],
    ...over,
  });
}
const TODAY = '2026-11-20';

describe('a PO already in the books is counted once (19 Dec 2026)', () => {
  /* RM 40,000 of the RM 65,000 expected is ordered from one supplier and in the books. Counted as ordered too, the
     project would stand at RM 89,500. */
  const bought = (over: Record<string, Row[]>) => world({
    purchase_orders: [
      { id: 'p1', company_id: CO, project_id: 7, supplier_id: 's1', status: 'SUBMITTED', total_sen: 950_000, po_date: '2026-11-05', po_number: 'PO-0123' },
      { id: 'p2', company_id: CO, project_id: 7, supplier_id: 's2', supplier: { code: '400-M001', name: 'ALI (X0000001) (PAINTING)' },
        status: 'SUBMITTED', total_sen: 4_000_000, po_date: '2026-11-06', po_number: 'PO-0124' },
    ],
    journal_entries: [{ id: 'je', company_id: CO, entry_date: '2026-11-10', posted: true }],
    journal_entry_lines: [{ id: 'jl', company_id: CO, journal_entry_id: 'je', account_code: '620-0010', debit_sen: 4_000_000, credit_sen: 0, project_id: 7 }],
    ...over,
  });
  const kinds = (sb: ReturnType<typeof world>) => sb.tables.reno_cost_alerts.map((a) => a.kind);

  it('billed through a payment request: the AP invoice does not name the PO', async () => {
    const sb = bought({
      ap_invoices: [{ id: 'ap', company_id: CO, supplier_id: 's2', status: 'POSTED', total_sen: 4_000_000, invoice_date: '2026-11-10' }],
      ap_invoice_lines: [{ id: 'al', company_id: CO, invoice_id: 'ap', project_id: 7, amount_sen: 4_000_000 }],
    });
    await sweepCostAlerts(sb, CO, { today: TODAY });
    expect(kinds(sb)).toEqual(['LINE_OVER']);
  });

  it('paid by a voucher with no bill, the payee typed in', async () => {
    const sb = bought({
      payment_vouchers: [{ id: 'pv', company_id: CO, status: 'POSTED', voucher_date: '2026-11-10', payee_name: 'ALI (X0000001)' }],
      payment_voucher_lines: [{ id: 'vl', company_id: CO, pv_id: 'pv', project_id: 7, debit_account_code: '620-0010', amount_sen: 4_000_000 }],
    });
    await sweepCostAlerts(sb, CO, { today: TODAY });
    expect(kinds(sb)).toEqual(['LINE_OVER']);
  });

  it('still waiting for its bill: ordered on top of what is spent, and over', async () => {
    const sb = bought({});
    await sweepCostAlerts(sb, CO, { today: TODAY });
    expect(sb.tables.reno_cost_alerts.find((a) => a.kind === 'PROJECT_OVER')).toMatchObject({ budget_sen: 6_500_000, committed_sen: 8_950_000, gap_sen: 2_450_000 });
  });
});

describe('sweepCostAlerts', () => {
  it('raises one line alert and leaves it open on the next sweep', async () => {
    const sb = world();
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 1 });
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 0, updated: 0, cleared: 0 });
    expect(sb.tables.reno_cost_alerts).toMatchObject([{ so_doc_no: SO, kind: 'LINE_OVER', so_item_id: 'k', status: 'OPEN', committed_sen: 950_000, gap_sen: 150_000 }]);
  });

  it('a kept alert stays kept until the gap grows by another threshold', async () => {
    const sb = world();
    await sweepCostAlerts(sb, CO, { today: TODAY });
    Object.assign(sb.tables.reno_cost_alerts[0]!, { status: 'KEPT', resolved_at: '2026-11-20T05:00:00Z' });
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 0 });
    sb.tables.purchase_order_items[0]!.line_total_sen = 1_010_000;
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 1 });
    expect(sb.tables.reno_cost_alerts.filter((a) => a.status === 'OPEN')).toHaveLength(1);
  });

  it('a kept alert does not come back when the committed figure falls (review 1)', async () => {
    const sb = world();
    await sweepCostAlerts(sb, CO, { today: TODAY });
    Object.assign(sb.tables.reno_cost_alerts[0]!, { status: 'KEPT', resolved_at: '2026-11-20T05:00:00Z' });
    /* Down from 950,000 to 880,000: still over the line by 80,000 (> 50,000) but less than when finance kept it. */
    sb.tables.purchase_order_items[0]!.line_total_sen = 880_000;
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 0 });
  });

  it('a decision made while the sweep runs is not overwritten (review 2)', async () => {
    const sb = world();
    await sweepCostAlerts(sb, CO, { today: TODAY });
    sb.tables.purchase_orders[0]!.status = 'CANCELLED';
    /* The user keeps it after the sweep read it as OPEN: the sweep's clear must not touch a row that is no longer OPEN. */
    const realFrom = sb.from.bind(sb);
    (sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = realFrom(t) as { update: (...a: unknown[]) => unknown };
      if (t === 'reno_cost_alerts') {
        const upd = q.update.bind(q);
        /* The Keep lands between the sweep's read and its write. */
        q.update = (...a: unknown[]) => { Object.assign(sb.tables.reno_cost_alerts[0]!, { status: 'KEPT', note: 'x' }); return upd(...a); };
      }
      return q;
    };
    await sweepCostAlerts(sb, CO, { today: TODAY });
    expect(sb.tables.reno_cost_alerts[0]!.status).toBe('KEPT');
  });

  it('an alert already open that the sweep did not see does not stop the sweep (review 3)', async () => {
    const sb = world({
      mfg_sales_order_items: [
        { id: 'k', doc_no: SO, company_id: CO, qty: 1, total_sen: 0, line_cost_sen: 800_000, cancelled: false, description: 'Kitchen cabinet', created_at: '2026-11-03T03:00:00Z' },
        { id: 'w', doc_no: SO, company_id: CO, qty: 1, total_sen: 0, line_cost_sen: 5_700_000, cancelled: false, description: 'Wet works', created_at: '2026-11-03T03:00:00Z' },
        { id: 'b', doc_no: SO, company_id: CO, qty: 1, total_sen: 0, line_cost_sen: 100_000, cancelled: false, description: 'Basin', created_at: '2026-11-03T03:00:00Z' },
      ],
      purchase_order_items: [
        { id: 'i1', company_id: CO, purchase_order_id: 'p1', so_item_id: 'k', qty: 1, line_total_sen: 950_000 },
        { id: 'i2', company_id: CO, purchase_order_id: 'p1', so_item_id: 'b', qty: 1, line_total_sen: 300_000 },
      ],
    });
    const realFrom = sb.from.bind(sb);
    (sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = realFrom(t) as Record<string, unknown>;
      if (t !== 'reno_cost_alerts') return q;
      const ins = (q.insert as (r: Row) => { select: () => { single: () => Promise<unknown> } }).bind(q);
      q.insert = (r: Row) => (r.so_item_id === 'k'
        ? { select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reno_cost_alerts_one_open"' } }) }) }
        : ins(r));
      return q;
    };
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 1 });
    expect(sb.tables.reno_cost_alerts.map((a) => a.so_item_id)).toEqual(['b']);
  });

  it('an unchanged open alert is not rewritten', async () => {
    const sb = world();
    await sweepCostAlerts(sb, CO, { today: TODAY });
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ updated: 0 });
    sb.tables.purchase_order_items[0]!.line_total_sen = 990_000;
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ updated: 1 });
  });

  it('a gone condition clears', async () => {
    const sb = world();
    await sweepCostAlerts(sb, CO, { today: TODAY });
    sb.tables.purchase_orders[0]!.status = 'CANCELLED';
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ cleared: 1 });
    expect(sb.tables.reno_cost_alerts[0]!.status).toBe('CLEARED');
  });

  it('another company\'s alerts are left alone', async () => {
    const sb = world({ reno_cost_alerts: [{ id: 'x', company_id: 9, so_doc_no: SO, kind: 'PROJECT_OVER', so_item_id: null, status: 'OPEN', budget_sen: 1, committed_sen: 2, gap_sen: 1 }] });
    await sweepCostAlerts(sb, CO, { today: TODAY });
    expect(sb.tables.reno_cost_alerts.find((a) => a.id === 'x')!.status).toBe('OPEN');
  });

  it('the HOD email is off by default; on, each new alert is sent once', async () => {
    const send = vi.fn(async (_m: { to: string[]; subject: string; html: string }) => true);
    const off = world({ acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-11-01', reno_alert_hod_emails: 'hod@example.com' }] });
    expect(await sweepCostAlerts(off, CO, { today: TODAY, send })).toMatchObject({ mailed: 0 });
    expect(send).not.toHaveBeenCalled();

    const on = world({ acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-11-01', reno_alert_hod_notify: true, reno_alert_hod_emails: 'hod@example.com' }] });
    expect(await sweepCostAlerts(on, CO, { today: TODAY, send })).toMatchObject({ mailed: 1 });
    await sweepCostAlerts(on, CO, { today: TODAY, send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ to: ['hod@example.com'] });
    expect(on.tables.reno_cost_alerts[0]!.hod_notified_at).toBeTruthy();
  });

  it('uses the company\'s own threshold', async () => {
    const sb = world({ acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-11-01', reno_alert_min_sen: 200_000, reno_alert_pct_bp: 500 }] });
    expect(await sweepCostAlerts(sb, CO, { today: TODAY })).toMatchObject({ raised: 0 });
  });
});
