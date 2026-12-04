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
     · the handler wants a month;
     · what each job charges the owner, as the job keeps it (0437); a no-job line's owner recovery (Petty cash);
     · which lines can be put on a job, and each such unit's jobs to choose from (no pass key job, newest first);
     · before 0437, no charge and nothing to choose, the list as before;
     · Choose job puts a no-job Maintenance line on one of its unit's jobs, and refuses everything else (chew, 4 Dec
       2026: "就放在到时让他们选job"). */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { CHOICES_PER_UNIT, chooseJob, isMaintenanceLine, maintenanceSpend, stageOf } from '../src/conts/maintenance-spend';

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
/* The billing columns 0437 adds to public.conts_maintenance_jobs: missing before it is applied. */
const BILLING = ['job_type', 'reported_at', 'ended_at', 'resolved_at', 'quoted_amount', 'final_amount', 'charge_to', 'billing_date', 'owner_charged'];
const job = (id: string, unit_id: string, title: string, reported_at: string, over: Row = {}): Row => ({
  id, unit_id, title, assignee_user_id: null, state: 'reported', job_type: 'normal', reported_at, ended_at: null, resolved_at: null,
  quoted_amount: null, final_amount: null, charge_to: null, billing_date: null, owner_charged: null, ...over,
});
const world = (subs = SUBS, opts: { before0437?: boolean } = {}) => publicTablesOnly(fakeSb({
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
    receipt('r10', 'CLM-2611-200', '2026-11-25', { company_id: 2, amount_sen: 400 }),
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
    line('l10', 'r10', 400, { unit_id: 'u-a3105', sub_department_id: 's-mnt' }),
  ],
  staff_receipt_files: [
    { id: 'f1', receipt_id: 'r1', r2_key: 'k1', file_name: 'IMG-1.jpeg', mime: 'image/jpeg', byte_size: 1, created_at: '2026-11-20T10:00:00Z' },
    { id: 'f3', receipt_id: 'r3', r2_key: 'k3', file_name: 'paint.pdf', mime: 'application/pdf', byte_size: 1, created_at: '2026-11-28T10:00:00Z' },
  ],
  conts_departments: [{ id: MAINT_DEPT, name: 'Maintenance', kind: 'maintenance', side: 'rental' }, { id: 'dept-hk', name: 'Housekeeping', kind: 'cleaning', side: 'rental' }],
  conts_staff: [{ id: 'u-amin', full_name: 'Amin' }, { id: 'u-kim', full_name: 'Kim' }],
  conts_maintenance_jobs: [
    job('job-basin', 'u-b1703a', 'Master bathroom basin leaking', '2026-11-27T02:00:00.000Z',
      { state: 'in_progress', ended_at: '2026-11-28T09:00:00.000Z', charge_to: 'owner', quoted_amount: 4500 }),
    job('job-lock', 'u-b3302', 'Smartlock low battery', '2026-11-19T17:30:00.000Z',
      { state: 'resolved', resolved_at: '2026-11-21T03:00:00.000Z', charge_to: 'owner', final_amount: 3500, billing_date: '2026-11-21', owner_charged: 3500 }),
    /* ASTRUM A31-05's jobs: two repairs, a pass key handover, and another unit's. */
    job('job-socket', 'u-a3105', 'No power at the bedroom socket', '2026-11-26T01:00:00.000Z', { state: 'in_progress' }),
    job('job-paint', 'u-a3105', 'Repaint the living room wall', '2026-10-02T01:00:00.000Z', { state: 'resolved', charge_to: 'the_conts', final_amount: 0 }),
    job('job-card', 'u-a3105', 'Pass key: 2 cards', '2026-11-30T01:00:00.000Z', { job_type: 'pass_key' }),
  ],
  staff_receipt_recoveries: [{ receipt_id: 'r3', unit_id: 'u-a3105', amount_sen: 1000, adjustment_id: null }],
  conts_units: [
    { id: 'u-b1703a', building: 'CONTINEW', unit_number: 'B17-03A', unit_code: 'B-17-03A' },
    { id: 'u-a3105', building: 'ASTRUM AMPANG', unit_number: 'A31-05', unit_code: null },
    { id: 'u-b3302', building: 'CONTINEW', unit_number: 'B33-02', unit_code: 'B-33-02' },
  ],
}, opts.before0437 ? { conts_maintenance_jobs: BILLING } : {}), ['conts_departments', 'conts_staff', 'conts_maintenance_jobs', 'conts_units']);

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

describe('what the owner pays, and choosing a job', () => {
  test("each job's row shows what the job charges; a no-job line its owner recovery", async () => {
    const r = await maintenanceSpend(world(), CO, '2026-11');
    expect(r.jobBilling).toBe(true);
    const by = new Map(r.rows.map((x) => [x.lineId, x]));
    /* Repair finished, not Done: the quote, nothing charged yet. */
    expect(by.get('l1')!.jobCharge).toEqual({ stage: 'repaired', chargeTo: 'owner', quoteSen: 4500, finalSen: null, ownerChargedSen: null, billingDate: null });
    /* Done: what Mark done put on the owner's statement, and its day. */
    expect(by.get('l9')!.jobCharge).toEqual({ stage: 'done', chargeTo: 'owner', quoteSen: null, finalSen: 3500, ownerChargedSen: 3500, billingDate: '2026-11-21' });
    expect(by.get('l2')).toMatchObject({ jobCharge: null, recovery: null, canChooseJob: true });
    /* Finance set the owner's pay-back on CLM-2611-080's unit: that line is not put on a job here (charged twice). */
    expect(by.get('l3a')).toMatchObject({ jobCharge: null, recovery: { amountSen: 1000, charged: false }, canChooseJob: false });
    expect(by.get('l1')!.canChooseJob).toBe(false);
  });

  test("the unit's jobs to choose from: newest first, never a pass key job", async () => {
    const r = await maintenanceSpend(world(), CO, '2026-11');
    expect(Object.keys(r.choices)).toEqual(['u-a3105']);
    expect(r.choices['u-a3105']).toEqual([
      { id: 'job-socket', title: 'No power at the bedroom socket', reportedOn: '2026-11-26', stage: 'open' },
      { id: 'job-paint', title: 'Repaint the living room wall', reportedOn: '2026-10-02', stage: 'done' },
    ]);
    /* The day is Malaysia's: reported 17:30 UTC on 19 Nov is 20 Nov there. */
    const sb = world();
    (sb as unknown as { tables: Record<string, Row[]> }).tables.conts_maintenance_jobs.push(job('job-late', 'u-a3105', 'Door hinge', '2026-11-19T17:30:00.000Z'));
    expect((await maintenanceSpend(sb, CO, '2026-11')).choices['u-a3105']!.find((x) => x.id === 'job-late')!.reportedOn).toBe('2026-11-20');
    expect(stageOf({ state: 'resolved', ended_at: null })).toBe('done');
    expect(stageOf({ state: 'in_progress', ended_at: '2026-11-28T09:00:00Z' })).toBe('repaired');
    expect(stageOf({ state: 'reported', ended_at: null })).toBe('open');
  });

  test(`at most ${CHOICES_PER_UNIT} jobs a unit`, async () => {
    const sb = world();
    const t = (sb as unknown as { tables: Record<string, Row[]> }).tables;
    for (let i = 0; i < CHOICES_PER_UNIT + 5; i++) t.conts_maintenance_jobs.push(job(`job-x${i}`, 'u-a3105', `Job ${i}`, `2025-01-${String((i % 28) + 1).padStart(2, '0')}T01:00:00.000Z`));
    const r = await maintenanceSpend(sb, CO, '2026-11');
    expect(r.choices['u-a3105']).toHaveLength(CHOICES_PER_UNIT);
    expect(r.choices['u-a3105']!.slice(0, 2).map((x) => x.id)).toEqual(['job-socket', 'job-paint']);
  });

  test('before 0437: the same list, with no charge and nothing to choose', async () => {
    const r = await maintenanceSpend(world(SUBS, { before0437: true }), CO, '2026-11');
    expect(r.jobBilling).toBe(false);
    expect(r.rows.map((x) => x.lineId)).toEqual(['l9', 'l1', 'l2', 'l3a']);
    expect(r.rows.every((x) => x.jobCharge === null && !x.canChooseJob)).toBe(true);
    expect(r.rows[1]!.jobTitle).toBe('Master bathroom basin leaking');
    expect(r.choices).toEqual({});
    expect(r.totals.amountSen).toBe(5960);
  });

  test('Choose job puts the line on the job, once', async () => {
    const sb = world();
    const t = (sb as unknown as { tables: Record<string, Row[]> }).tables;
    expect(await chooseJob(sb, CO, 'l2', 'job-socket')).toEqual({ ok: true, lineId: 'l2', jobId: 'job-socket', jobTitle: 'No power at the bedroom socket' });
    expect(t.staff_receipt_lines.find((l) => l.id === 'l2')).toMatchObject({ maintenance_issue_id: 'job-socket', unit_id: 'u-a3105', sub_department_id: 's-mnt', amount_sen: 1120 });
    expect(t.entity_audit_log).toEqual([expect.objectContaining({
      entity_type: 'STAFF_RECEIPT', entity_id: 'r2', entity_doc_no: 'CLM-2611-076', action: 'UPDATE', company_id: CO,
      field_changes: [{ field: 'line_job', from: null, to: 'No power at the bedroom socket' }],
    })]);
    /* Now the job's row: on the job, with the job's charge; nothing left to choose on that unit but CLM-2611-080's line. */
    const r = await maintenanceSpend(sb, CO, '2026-11');
    expect(r.rows.find((x) => x.lineId === 'l2')).toMatchObject({ jobId: 'job-socket', jobTitle: 'No power at the bedroom socket', canChooseJob: false, jobCharge: { stage: 'open' } });
    expect(r.totals.onJob).toEqual({ lines: 3, amountSen: 2960 });
    expect(r.choices).toEqual({});
    /* A second choice is told, not written over. */
    expect(await chooseJob(sb, CO, 'l2', 'job-paint')).toMatchObject({ ok: false, status: 409, error: 'has_job' });
    expect(t.staff_receipt_lines.find((l) => l.id === 'l2')!.maintenance_issue_id).toBe('job-socket');
  });

  test('Choose job refuses everything else', async () => {
    const sb = world();
    const refused = async (lineId: string, jobId: string) => {
      const r = await chooseJob(sb, CO, lineId, jobId);
      return r.ok ? 'ok' : `${r.status} ${r.error}`;
    };
    expect(await refused('l2', 'job-card')).toBe('422 pass_key');
    expect(await refused('l2', 'job-basin')).toBe('422 other_unit');
    expect(await refused('l2', 'job-gone')).toBe('404 job_not_found');
    expect(await refused('l3a', 'job-socket')).toBe('409 owner_pays_back');
    expect(await refused('l3b', 'job-socket')).toBe('409 not_maintenance');
    expect(await refused('l1', 'job-basin')).toBe('409 has_job');
    expect(await refused('l5', 'job-socket')).toBe('409 left_out');
    expect(await refused('l10', 'job-socket')).toBe('404 not_found');
    expect(await refused('l-none', 'job-socket')).toBe('404 not_found');
    const t = (sb as unknown as { tables: Record<string, Row[]> }).tables;
    t.staff_receipt_lines.push(line('l11', 'r2', 100, { sub_department_id: 's-mnt', sort: 1 }));
    expect(await refused('l11', 'job-socket')).toBe('409 no_unit');
    expect(t.staff_receipt_lines.filter((l) => l.maintenance_issue_id).map((l) => l.id).sort()).toEqual(['l1', 'l4', 'l6', 'l9']);
    expect(t.entity_audit_log ?? []).toEqual([]);
    /* Before 0437 nothing can be chosen. */
    expect(await chooseJob(world(SUBS, { before0437: true }), CO, 'l2', 'job-socket')).toMatchObject({ ok: false, status: 409, error: 'not_ready' });
  });

  test("the handlers: Petty cash's edit to choose, and the list says who may", async () => {
    const { Hono } = await import('hono');
    const { chooseJobHandler, maintenanceSpendHandler } = await import('../src/conts/maintenance-spend');
    const sb = world();
    const app = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => {
        c.set('supabase' as never, sb as never); c.set('companyId' as never, CO as never);
        c.set('houzsUser' as never, { name: 'Chew', permissions_set: new Set(perms) } as never);
        await next();
      });
      a.get('/r', maintenanceSpendHandler as never);
      a.post('/r/lines/:lineId/job', chooseJobHandler as never);
      return a;
    };
    const post = (a: ReturnType<typeof app>, lineId: string, body: unknown) =>
      a.request(`/r/lines/${lineId}/job`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const viewer = app(['scm.ledger.use']);
    const editor = app(['scm.ledger.use', 'scm.payment_voucher.write']);
    expect(((await (await viewer.request('/r?month=2026-11')).json()) as { mayChooseJob: boolean }).mayChooseJob).toBe(false);
    expect(((await (await editor.request('/r?month=2026-11')).json()) as { mayChooseJob: boolean }).mayChooseJob).toBe(true);
    expect((await post(viewer, 'l2', { jobId: 'job-socket' })).status).toBe(403);
    expect((await post(editor, 'l2', {})).status).toBe(422);
    const refused = await post(editor, 'l2', { jobId: 'job-card' });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: 'pass_key', message: expect.stringContaining('pass key') });
    const ok = await post(editor, 'l2', { jobId: 'job-socket' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, jobId: 'job-socket' });
    expect((await post(editor, 'l2', { jobId: 'job-socket' })).status).toBe(409);
  });
});
