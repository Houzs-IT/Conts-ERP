/* Maintenance spend (chew, 4 Dec 2026: "我想要一个list 可以看到maintenance task 时spend的价钱"). Pinned:
     · a receipt line for a maintenance job counts (the job's Claim box), with the job's title and the line's unit, else
       the job's own unit;
     · a line on the Maintenance sub-department counts with no job (the Receipts page), with its unit;
     · a line on another sub-department does not count, even naming a unit; a receipt with both counts only its
       maintenance line, at the line's amount;
     · rejected and replaced receipts are left out; every other status counts and is shown;
     · the month is the receipt's spend date: other months do not count;
     · what was bought is the line's description, else the receipt's note; the shop, the files and who handed it in;
     · totals: all, on a job, no job;
     · with no Maintenance sub-department mapped, only lines on a job count;
     · the handler wants a month. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { isMaintenanceLine, maintenanceSpend } from '../src/conts/maintenance-spend';

const CO = 1;
const MAINT_DEPT = 'dept-maint';
const sub = (id: string, department: string, name: string, fixed_key: string | null, staff_department_id: string | null, sort: number) =>
  ({ id, company_id: CO, department, name, fixed_key, staff_department_id, active: true, sort });
const receipt = (id: string, no: string, spend_date: string, over: Row = {}): Row => ({
  id, company_id: CO, receipt_no: no, submitter_user_id: 'u-amin', float_id: 'f-1', spend_date, amount_sen: 0, vendor_name: null, note: null,
  status: 'HANDED_IN', reject_reason: null, checked_at: null, checked_by: null, topup_pv_id: null, payback_pv_id: null, replaces_id: null,
  source: 'pos', created_at: `${spend_date}T10:00:00Z`, ...over,
});
const line = (id: string, receipt_id: string, amount_sen: number, over: Row = {}): Row => ({
  id, receipt_id, department: 'rental', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null, amount_sen,
  description: null, sort: 0, sub_department_id: null, ...over,
});

const SUBS = [
  sub('s-gen', 'rental', 'Rental (general)', 'rental_general', null, 10), sub('s-mnt', 'rental', 'Maintenance', null, MAINT_DEPT, 30),
  sub('s-dc', 'supply', 'Renovation (Dream Crafter)', 'dreamcrafter', null, 10), sub('s-co', 'shared', 'Company', 'company', null, 10),
];
const world = (subs = SUBS) => publicTablesOnly(fakeSb({
  acc_sub_departments: subs,
  staff_receipts: [
    receipt('r1', 'CLM-2611-005', '2026-11-20', { amount_sen: 1290 }),
    receipt('r2', 'CLM-2611-076', '2026-11-27', { amount_sen: 1120, vendor_name: ' MR D.I.Y. SDN. BHD. ', status: 'TOPPED_UP' }),
    receipt('r3', 'CLM-2611-080', '2026-11-28', { amount_sen: 5000, vendor_name: 'ACE HARDWARE', note: 'Paint and brush', submitter_user_id: 'u-kim' }),
    receipt('r4', 'CLM-2611-090', '2026-11-29', { amount_sen: 900, status: 'REJECTED' }),
    receipt('r5', 'CLM-2611-091', '2026-11-29', { amount_sen: 800, status: 'REPLACED' }),
    receipt('r6', 'CLM-2610-001', '2026-10-31', { amount_sen: 700 }),
    receipt('r7', 'CLM-2612-001', '2026-12-01', { amount_sen: 600 }),
    receipt('r8', 'CLM-2611-100', '2026-11-30', { amount_sen: 2500 }),
    receipt('r9', 'CLM-2611-003', '2026-11-20', { amount_sen: 550, note: 'Smartlock battery' }),
  ],
  staff_receipt_lines: [
    line('l1', 'r1', 1290, { maintenance_issue_id: 'job-basin', unit_id: 'u-b1703a', sub_department_id: 's-mnt' }),
    line('l2', 'r2', 1120, { unit_id: 'u-a3105', sub_department_id: 's-mnt', description: ' Socket issue No Supply buy and change ' }),
    line('l3a', 'r3', 3000, { unit_id: 'u-a3105', sub_department_id: 's-mnt', sort: 0 }),
    line('l3b', 'r3', 2000, { unit_id: 'u-a3105', sub_department_id: 's-gen', description: 'Hangers', sort: 1 }),
    line('l4', 'r4', 900, { maintenance_issue_id: 'job-basin', unit_id: 'u-b1703a' }),
    line('l5', 'r5', 800, { unit_id: 'u-a3105', sub_department_id: 's-mnt' }),
    line('l6', 'r6', 700, { maintenance_issue_id: 'job-basin', unit_id: 'u-b1703a' }),
    line('l7', 'r7', 600, { unit_id: 'u-a3105', sub_department_id: 's-mnt' }),
    line('l8', 'r8', 2500, { unit_id: 'u-a3105', sub_department_id: 's-dc', description: 'Tiles' }),
    line('l9', 'r9', 550, { maintenance_issue_id: 'job-lock' }),
  ],
  staff_receipt_files: [
    { id: 'f1', receipt_id: 'r1', r2_key: 'k1', file_name: 'IMG-1.jpeg', mime: 'image/jpeg', byte_size: 1, created_at: '2026-11-20T10:00:00Z' },
    { id: 'f3', receipt_id: 'r3', r2_key: 'k3', file_name: 'paint.pdf', mime: 'application/pdf', byte_size: 1, created_at: '2026-11-28T10:00:00Z' },
  ],
  conts_departments: [{ id: MAINT_DEPT, name: 'Maintenance', kind: 'maintenance', side: 'rental' }, { id: 'dept-hk', name: 'Housekeeping', kind: 'cleaning', side: 'rental' }],
  conts_staff: [{ id: 'u-amin', full_name: 'Amin' }, { id: 'u-kim', full_name: 'Kim' }],
  conts_maintenance_jobs: [
    { id: 'job-basin', unit_id: 'u-b1703a', title: 'Master bathroom basin leaking', assignee_user_id: null, state: 'in_progress' },
    { id: 'job-lock', unit_id: 'u-b3302', title: 'Smartlock low battery', assignee_user_id: null, state: 'in_progress' },
  ],
  conts_units: [
    { id: 'u-b1703a', building: 'CONTINEW', unit_number: 'B17-03A', unit_code: 'B-17-03A' },
    { id: 'u-a3105', building: 'ASTRUM AMPANG', unit_number: 'A31-05', unit_code: null },
    { id: 'u-b3302', building: 'CONTINEW', unit_number: 'B33-02', unit_code: 'B-33-02' },
  ],
}), ['conts_departments', 'conts_staff', 'conts_maintenance_jobs', 'conts_units']);

describe('maintenance spend: which lines', () => {
  test('a line for a job, or on Maintenance, and nothing else', () => {
    expect(isMaintenanceLine({ maintenance_issue_id: 'j', sub_department_id: null }, 's-mnt')).toBe(true);
    expect(isMaintenanceLine({ maintenance_issue_id: null, sub_department_id: 's-mnt' }, 's-mnt')).toBe(true);
    expect(isMaintenanceLine({ maintenance_issue_id: null, sub_department_id: 's-gen' }, 's-mnt')).toBe(false);
    expect(isMaintenanceLine({ maintenance_issue_id: null, sub_department_id: null }, null)).toBe(false);
  });

  test("November's lines, in date order, each as handed in", async () => {
    const r = await maintenanceSpend(world(), CO, '2026-11');
    expect(r).toMatchObject({ month: '2026-11', from: '2026-11-01', to: '2026-11-30', maintenance: 'Maintenance' });
    expect(r.rows.map((x) => [x.receiptNo, x.lineId, x.amountSen])).toEqual([
      ['CLM-2611-003', 'l9', 550], ['CLM-2611-005', 'l1', 1290], ['CLM-2611-076', 'l2', 1120], ['CLM-2611-080', 'l3a', 3000],
    ]);
    const [lock, basin, socket, paint] = r.rows;
    expect(basin).toMatchObject({
      spendDate: '2026-11-20', unitId: 'u-b1703a', unitLabel: 'CONTINEW B-17-03A', jobId: 'job-basin', jobTitle: 'Master bathroom basin leaking',
      what: null, shop: null, status: 'HANDED_IN', handedInBy: 'Amin', files: [{ id: 'f1', fileName: 'IMG-1.jpeg', mime: 'image/jpeg' }],
    });
    /* A job's line with no unit takes the job's own unit. */
    expect(lock).toMatchObject({ unitId: 'u-b3302', unitLabel: 'CONTINEW B-33-02', jobTitle: 'Smartlock low battery', what: 'Smartlock battery', files: [] });
    expect(socket).toMatchObject({ unitLabel: 'ASTRUM AMPANG A31-05', jobId: null, jobTitle: null, what: 'Socket issue No Supply buy and change', shop: 'MR D.I.Y. SDN. BHD.', status: 'TOPPED_UP' });
    /* Only the receipt's Maintenance line, at its own amount; the note stands in for a line with no description. */
    expect(paint).toMatchObject({ amountSen: 3000, what: 'Paint and brush', shop: 'ACE HARDWARE', handedInBy: 'Kim' });
    expect(r.totals).toEqual({ lines: 4, amountSen: 5960, onJob: { lines: 2, amountSen: 1840 }, noJob: { lines: 2, amountSen: 4120 } });
  });

  test('another month has its own lines', async () => {
    const oct = await maintenanceSpend(world(), CO, '2026-10');
    expect(oct.rows.map((x) => x.lineId)).toEqual(['l6']);
    expect(oct.to).toBe('2026-10-31');
    const dec = await maintenanceSpend(world(), CO, '2026-12');
    expect(dec.rows.map((x) => x.lineId)).toEqual(['l7']);
  });

  test('with no Maintenance sub-department mapped, only lines on a job', async () => {
    const r = await maintenanceSpend(world(SUBS.map((s) => ({ ...s, staff_department_id: null }))), CO, '2026-11');
    expect(r.maintenance).toBeNull();
    expect(r.rows.map((x) => x.lineId)).toEqual(['l9', 'l1']);
  });
});

describe('the handler', () => {
  test('wants a month', async () => {
    const { Hono } = await import('hono');
    const { maintenanceSpendHandler } = await import('../src/conts/maintenance-spend');
    const a = new Hono();
    a.use('*', async (c, next) => { c.set('supabase' as never, world() as never); c.set('companyId' as never, CO as never); await next(); });
    a.get('/r', maintenanceSpendHandler as never);
    expect((await a.request('/r?month=2026-13')).status).toBe(400);
    expect((await a.request('/r')).status).toBe(400);
    const ok = await a.request('/r?month=2026-11');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { totals: { amountSen: number } }).totals.amountSen).toBe(5960);
  });
});
