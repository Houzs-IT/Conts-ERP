/* The expected-cost review routes (plan docs/superpowers/plans/2026-11-02-renovation-expected-cost-review.md Task 3;
   SOP 4.2.1). Pinned: a change is stored as an adjustment on what the expected cost is now, answers the contract's open
   alerts and shows in the log; refusals for no permission, a bad amount, no reason and a handed-over project; keep
   once only; the count is the company's own; opening the list runs a check that is due; the settings are checked. */
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import {
  changeExpectedCostHandler, expectedCostLogHandler, keepCostAlertHandler, listCostAlertsHandler, pendingCostAlertsHandler, putAlertSettingsHandler,
} from './reno-cost-review-routes';

const CO = 2;
const SO = 'SO-2611-001';
const CHECKED = `scm.reno_cost_alerts_checked:${CO}`;
const minutesAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
const alert = (id: string, over: Row = {}): Row => ({
  id, company_id: CO, so_doc_no: SO, kind: 'LINE_OVER', so_item_id: 'k', budget_sen: 800_000, committed_sen: 950_000, gap_sen: 150_000,
  status: 'OPEN', raised_at: '2026-11-20T01:00:00Z', ...over,
});
function world(over: Record<string, Row[]> = {}) {
  return publicTablesOnly(fakeSb({
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-10-01' }],
    accounts: [],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, project_id: 7, doc_date: '2026-10-03', billed_before_golive_sen: 0, golive_cost_sen: null }],
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, status: 'RENO_IN_PROGRESS', project_id: 7 }],
    mfg_sales_order_items: [{ id: 'k', doc_no: SO, company_id: CO, qty: 1, total_sen: 10_000_000, line_cost_sen: 6_500_000, cancelled: false,
      description: 'Kitchen cabinet', created_at: '2026-10-03T03:00:00Z' }],
    projects: [{ id: 7, company_id: CO, name: 'SKYLINE D-25-13', handed_over_at: null }],
    purchase_orders: [{ id: 'p1', company_id: CO, project_id: 7, status: 'SUBMITTED', po_number: 'PO-0123' }],
    purchase_order_items: [{ id: 'i1', company_id: CO, purchase_order_id: 'p1', so_item_id: 'k', qty: 1, line_total_sen: 950_000 }],
    journal_entries: [], journal_entry_lines: [], sales_invoices: [], reno_contract_credits: [], reno_instalment_bills: [], acc_credit_notes: [],
    reno_expected_cost_changes: [],
    /* Checked just now: the alerts below stand as they are. */
    app_config: [{ key: CHECKED, value: minutesAgo(1) }],
    reno_cost_alerts: [alert('a1'), alert('a2', { kind: 'PROJECT_OVER', so_item_id: null }), alert('z', { company_id: 9 })],
    ...over,
  }), ['projects']);
}
const app = (sb: ReturnType<typeof fakeSb>, perms: string[]) => {
  const a = new Hono();
  a.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    c.set('houzsUser' as never, { id: 5, name: 'Chew', permissions_set: new Set(perms) } as never);
    await next();
  });
  a.get('/reno-cost-alerts', listCostAlertsHandler as never);
  a.get('/reno-cost-alerts/pending-count', pendingCostAlertsHandler as never);
  a.post('/reno-projects/:soDocNo/expected-cost', changeExpectedCostHandler as never);
  a.post('/reno-cost-alerts/:id/keep', keepCostAlertHandler as never);
  a.get('/reno-expected-cost-log', expectedCostLogHandler as never);
  a.put('/reno-alert-settings', putAlertSettingsHandler as never);
  return a;
};
const send = (a: Hono, method: string, path: string, body: unknown = {}) =>
  a.request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const FIN = ['scm.reno_estimate.change', 'scm.payment_voucher.post'];

describe('change the expected cost', () => {
  test('stores the change as an adjustment, answers the open alerts and shows in the log', async () => {
    const sb = world();
    const a = app(sb, FIN);
    const r = await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_500_000, expectedOldSen: 6_500_000, reason: 'Kitchen upgrade, HOD confirmed' });
    expect(r.status).toBe(201);
    expect(sb.tables.reno_expected_cost_changes).toMatchObject([{ so_doc_no: SO, old_expected_sen: 6_500_000, new_expected_sen: 7_500_000, adjustment_sen: 1_000_000, changed_by: 5, changed_by_name: 'Chew' }]);
    expect(sb.tables.reno_cost_alerts.filter((x) => x.company_id === CO).map((x) => x.status)).toEqual(['CHANGED', 'CHANGED']);
    expect(sb.tables.reno_cost_alerts.find((x) => x.id === 'z')!.status).toBe('OPEN');

    const log = await (await a.request('/reno-expected-cost-log')).json() as { rows: Row[] };
    expect(log.rows).toMatchObject([{
      outcome: 'Changed', projectName: 'SKYLINE D-25-13', oldSen: 6_500_000, newSen: 7_500_000, differenceSen: 1_000_000, by: 'Chew',
      reason: 'Kitchen upgrade, HOD confirmed',
    }]);
    expect(log.rows[0]!.cause).toContain('Line over budget: Kitchen cabinet (PO-0123)');
    expect(log.rows[0]!.cause).toContain('Project cost over the expected cost');
  });

  test('a second change is an adjustment on the first', async () => {
    const sb = world();
    const a = app(sb, FIN);
    await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_500_000, expectedOldSen: 6_500_000, reason: 'Up' });
    await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_000_000, expectedOldSen: 7_500_000, reason: 'Down a bit' });
    expect(sb.tables.reno_expected_cost_changes.map((x) => x.adjustment_sen)).toEqual([1_000_000, -500_000]);
    expect(sb.tables.reno_expected_cost_changes[1]!.old_expected_sen).toBe(7_500_000);
  });

  test('refusals', async () => {
    const sb = world();
    expect((await send(app(sb, ['scm.payment_voucher.post']), 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_500_000, reason: 'x' })).status).toBe(403);
    const a = app(sb, FIN);
    expect((await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_500_000, reason: ' ' })).status).toBe(400);
    expect((await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 0, reason: 'x' })).status).toBe(400);
    expect((await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 'abc', reason: 'x' })).status).toBe(400);
    expect((await send(a, 'POST', '/reno-projects/SO-NONE/expected-cost', { newExpectedSen: 1, expectedOldSen: 1, reason: 'x' })).status).toBe(404);
    const done = world({ mfg_sales_orders: [{ doc_no: SO, company_id: CO, status: 'RENO_COMPLETED', project_id: 7 }] });
    const r = await send(app(done, FIN), 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_500_000, expectedOldSen: 6_500_000, reason: 'x' });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: 'closed' });
    expect(sb.tables.reno_expected_cost_changes).toEqual([]);
  });

  test('a handed-over project with no expected cost may get its first one, once', async () => {
    const sb = world({
      mfg_sales_orders: [{ doc_no: SO, company_id: CO, status: 'RENO_COMPLETED', project_id: 7 }],
      mfg_sales_order_items: [{ id: 'k', doc_no: SO, company_id: CO, qty: 1, total_sen: 10_000_000, line_cost_sen: 0, cancelled: false,
        description: 'Kitchen cabinet', created_at: '2026-10-03T03:00:00Z' }],
    });
    const a = app(sb, FIN);
    const first = await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_000_000, expectedOldSen: 0, reason: '70% of the contract' });
    expect(first.status).toBe(201);
    const again = await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 8_000_000, expectedOldSen: 7_000_000, reason: 'x' });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'closed' });
  });
});

describe('two saves at once (review 4)', () => {
  test('a save from a figure that has moved on is refused, and so is the same save twice', async () => {
    const sb = world();
    const a = app(sb, FIN);
    const body = { newExpectedSen: 7_500_000, expectedOldSen: 6_500_000, reason: 'Up' };
    expect((await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, body)).status).toBe(201);
    /* The second user still saw RM 65,000. */
    const r = await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, body);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: 'stale' });
    expect(sb.tables.reno_expected_cost_changes).toHaveLength(1);
    /* Without the figure the user saw, nothing is saved. */
    expect((await send(a, 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_000_000, reason: 'x' })).status).toBe(400);
  });

  test('the database refusing a duplicate reads as stale', async () => {
    const sb = world();
    const realFrom = sb.from.bind(sb);
    (sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = realFrom(t) as Record<string, unknown>;
      if (t === 'reno_expected_cost_changes') q.insert = () => ({ select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate' } }) }) });
      return q;
    };
    const r = await send(app(sb, FIN), 'POST', `/reno-projects/${SO}/expected-cost`, { newExpectedSen: 7_500_000, expectedOldSen: 6_500_000, reason: 'Up' });
    expect(r.status).toBe(409);
    expect(sb.tables.reno_cost_alerts.filter((x) => x.company_id === CO).map((x) => x.status)).toEqual(['OPEN', 'OPEN']);
  });
});

describe('keep, the list and the count', () => {
  test('keep says so only when it was kept; a bad id is not found (review 6)', async () => {
    const sb = world();
    const realFrom = sb.from.bind(sb);
    (sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = realFrom(t) as { update: (...a: unknown[]) => unknown };
      if (t === 'reno_cost_alerts') {
        const upd = q.update.bind(q);
        /* The sweep clears it between the check and the write. */
        q.update = (...a: unknown[]) => { sb.tables.reno_cost_alerts[0]!.status = 'CLEARED'; return upd(...a); };
      }
      return q;
    };
    const r = await send(app(sb, FIN), 'POST', '/reno-cost-alerts/a1/keep', { note: 'Offset' });
    expect(r.status).toBe(409);
    expect(sb.tables.reno_cost_alerts[0]!.status).toBe('CLEARED');
    expect((await send(app(world(), FIN), 'POST', '/reno-cost-alerts/not-a-uuid/keep', { note: 'x' })).status).toBe(404);
  });

  test('keep once only, with a reason, and it shows in the log', async () => {
    const sb = world();
    const a = app(sb, FIN);
    expect((await send(a, 'POST', '/reno-cost-alerts/a1/keep', { note: '' })).status).toBe(400);
    expect((await send(a, 'POST', '/reno-cost-alerts/a1/keep', { note: 'Offset by cheaper tiles' })).status).toBe(200);
    expect((await send(a, 'POST', '/reno-cost-alerts/a1/keep', { note: 'again' })).status).toBe(409);
    expect((await send(a, 'POST', '/reno-cost-alerts/z/keep', { note: 'other company' })).status).toBe(404);
    const log = await (await a.request('/reno-expected-cost-log')).json() as { rows: Row[] };
    expect(log.rows).toMatchObject([{ outcome: 'Kept', reason: 'Offset by cheaper tiles', by: 'Chew', oldSen: null }]);
  });

  test('the list says what each alert is about; the count is the company\'s open alerts', async () => {
    const a = app(world(), FIN);
    const list = await (await a.request('/reno-cost-alerts')).json() as { alerts: Row[] };
    expect(list.alerts.map((x) => x.what).sort()).toEqual(['Line over budget: Kitchen cabinet', 'Project cost over the expected cost']);
    expect(list.alerts.find((x) => x.kind === 'LINE_OVER')).toMatchObject({ project_name: 'SKYLINE D-25-13', po_numbers: ['PO-0123'] });
    expect(await (await a.request('/reno-cost-alerts/pending-count')).json()).toEqual({ count: 2 });
  });
});

describe('opening the list runs the check when it is due: production has no timer for it (19 Dec 2026)', () => {
  type List = { checkedAt: string | null; alerts: Row[] };
  const open = async (sb: ReturnType<typeof fakeSb>) => await (await app(sb, FIN).request('/reno-cost-alerts')).json() as List;
  /** RM 9,500 ordered for a line that costs RM 65,000: what the check finds is a saving, not the two alerts kept so far. */
  const found = ['LINE_UNDER'];
  const kept = ['LINE_OVER', 'PROJECT_OVER'];
  const kindsOf = (l: List) => l.alerts.map((a) => a.kind).sort();

  test('never checked: it runs, says when, and stands for 30 minutes', async () => {
    const sb = world({ app_config: [] });
    const first = await open(sb);
    expect(kindsOf(first)).toEqual(found);
    expect(Date.now() - Date.parse(first.checkedAt!)).toBeLessThan(5_000);
    /* The PO is cancelled a minute later: the list waits for the next check to say so. */
    sb.tables.purchase_orders[0]!.status = 'CANCELLED';
    expect(await open(sb)).toMatchObject({ checkedAt: first.checkedAt, alerts: [{ kind: 'LINE_UNDER' }] });
    sb.tables.app_config[0]!.value = minutesAgo(31);
    expect(kindsOf(await open(sb))).toEqual([]);
    expect(sb.tables.app_config).toHaveLength(1);
  });

  test('29 minutes ago is recent enough; another company\'s check is not ours', async () => {
    const recent = minutesAgo(29);
    const still = await open(world({ app_config: [{ key: CHECKED, value: recent }] }));
    expect(still.checkedAt).toBe(recent);
    expect(kindsOf(still)).toEqual(kept);
    expect(kindsOf(await open(world({ app_config: [{ key: 'scm.reno_cost_alerts_checked:9', value: recent }] })))).toEqual(found);
  });

  test('a check that fails leaves the list as it was, with the time of the last good one', async () => {
    const old = minutesAgo(120);
    const good = world({ app_config: [{ key: CHECKED, value: old }] });
    const failing = publicTablesOnly(fakeSb(good.tables, { purchase_order_items: ['line_total_sen'] }), ['projects']);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await open(failing);
    expect(r.checkedAt).toBe(old);
    expect(kindsOf(r)).toEqual(kept);
    expect(said).toHaveBeenCalledOnce();
    said.mockRestore();
  });

  test('a project with costs and no expected cost says so', async () => {
    const sb = world({
      app_config: [],
      accounts: [{ company_id: CO, account_code: '620-0010', account_type: 'EXPENSE' }],
      mfg_sales_order_items: [{ id: 'k', doc_no: SO, company_id: CO, qty: 1, total_sen: 10_000_000, line_cost_sen: 0, cancelled: false,
        description: 'Kitchen cabinet', created_at: '2026-10-03T03:00:00Z' }],
      journal_entries: [{ id: 'je', company_id: CO, entry_date: '2026-10-10', posted: true }],
      journal_entry_lines: [{ id: 'jl', company_id: CO, journal_entry_id: 'je', account_code: '620-0010', debit_sen: 700_000, credit_sen: 0, project_id: 7 }],
      reno_cost_alerts: [],
    });
    expect((await open(sb)).alerts).toMatchObject([{ kind: 'PROJECT_OVER', budget_sen: 0, committed_sen: 700_000, what: 'No expected cost entered yet' }]);
  });
});

describe('alert settings', () => {
  test('are checked and saved', async () => {
    const sb = world();
    const a = app(sb, FIN);
    expect((await send(a, 'PUT', '/reno-alert-settings', { minSen: 50_000, pctBp: 20_000 })).status).toBe(400);
    expect((await send(a, 'PUT', '/reno-alert-settings', { minSen: 50_000, pctBp: 500, hodNotify: true, hodEmails: '' })).status).toBe(400);
    expect((await send(a, 'PUT', '/reno-alert-settings', { minSen: 80_000, pctBp: 300, hodNotify: true, hodEmails: 'hod@example.com; boss@example.com' })).status).toBe(200);
    expect(sb.tables.acc_company_settings[0]).toMatchObject({ reno_alert_min_sen: 80_000, reno_alert_pct_bp: 300, reno_alert_hod_notify: true, reno_alert_hod_emails: 'hod@example.com, boss@example.com' });
    expect((await send(app(sb, ['scm.reno_estimate.change']), 'PUT', '/reno-alert-settings', { minSen: 1, pctBp: 1 })).status).toBe(403);
  });
});
