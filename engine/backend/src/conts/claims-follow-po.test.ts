/* A claim nobody pays yet goes with its purchase order when the PO, or a line of it, moves to another project (chew, 16
   Dec 2026: seven claims were handed in before their POs named one, and paid as they stood they would have been the
   company's own cost). Driven through the PO page's own saves and the PO's line editor. Pinned:
     · it takes the PO's project, and its department when its own does not fit; what it comes to and says stays;
     · a PO for several projects splits it as a new claim would be, and one project is one line again;
     · only what it paid on that PO, and not a line a person put on a unit, a job or another project;
     · not one on a voucher, checked on a float, paid or turned down;
     · two people changing the PO at once: the second starts from what the first saved;
     · the PO, its goods receipts and the claims are saved together or not at all. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import type { Env, Variables } from '../scm/env';
import { withPoLineProjects } from '../scm/lib/fake-po-line-projects';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TRIPS = id(1); const TRIP_1 = id(11); const TRIP_2 = id(12); const TRIP_3 = id(13); const PANELS = id(2); const PANEL = id(21); const BARE = id(3);
const BLOSSOM = 7; const CEDAR = 8; const FIT_OUT = 9;

const world = () => {
  const po = (poId: string, no: string): Row => ({ id: poId, company_id: 1, po_number: no, status: 'RECEIVED', project_id: null });
  const line = (lineId: string, poId: string, line_no: number, sen: number): Row =>
    ({ id: lineId, company_id: 1, purchase_order_id: poId, line_no, qty: 1, unit_price_sen: sen, line_total_sen: sen, item_code: 'TRIP', item_group: 'accessory', project_id: null, so_item_id: null, production_material_id: null });
  const sub = (subId: string, department: string, fixed_key: string | null, staff_department_id: string | null = null): Row =>
    ({ id: subId, company_id: 1, department, name: subId, fixed_key, staff_department_id, active: true, sort: 0 });
  const project = (projectId: number, over: Row): Row => ({ id: projectId, company_id: 1, code: `RN-${projectId}`, name: `PROJECT ${projectId}`, funding: 'customer', internal_department: null, brand: null, finance_kind: null, ...over });
  return fakeSb(withPoLineProjects({
    projects: [project(BLOSSOM, { finance_kind: 'RENOVATION' }), project(CEDAR, { finance_kind: 'INHOUSE_RENOVATION' }), project(FIT_OUT, { funding: 'internal', internal_department: 'rental' })],
    project_brands: [],
    purchase_orders: [po(TRIPS, 'TC-PO-2612-093'), po(PANELS, 'TC-PO-2612-094'), po(BARE, 'TC-PO-2612-100')],
    purchase_order_items: [line(TRIP_1, TRIPS, 1, 23_570), line(TRIP_2, TRIPS, 2, 5_650), line(TRIP_3, TRIPS, 3, 15_110), line(PANEL, PANELS, 1, 10_000)],
    mfg_sales_orders: [{ doc_no: 'TC-SO-1', company_id: 1, project_id: CEDAR, status: 'CONFIRMED' }],
    mfg_sales_order_items: [{ id: 'so-line', company_id: 1, doc_no: 'TC-SO-1', item_code: 'TRIP', item_group: 'accessory', qty: 1, po_qty_picked: 0 }],
    grns: [{ id: 'grn-1', company_id: 1, purchase_order_id: TRIPS, project_id: null, received_at_site: false }],
    production_orders: [],
    acc_sub_departments: [
      sub('rental', 'rental', 'rental_general'), sub('maintenance', 'rental', null, 'dept-maintenance'), sub('dream-crafter', 'supply', 'dreamcrafter'),
      sub('the-conts', 'supply', 'theconts'), sub('company', 'shared', 'company'),
    ],
    conts_staff: [{ id: 'buyer', department_id: 'dept-property', department_side: 'both' }, { id: 'technician', department_id: 'dept-maintenance', department_side: 'conts' }],
    petty_cash_floats: [{ id: 'float-1', company_id: 1, department_id: 'dept-maintenance' }],
    staff_receipts: [], staff_receipt_lines: [], entity_audit_log: [], app_config: [],
  }));
};
let sb = world();
vi.mock('../db/supabase', () => ({ getSupabaseService: () => publicTablesOnly(sb, ['projects', 'project_brands', 'conts_staff', 'conts_departments']) }));
vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
vi.mock('./project-limit-routes', () => ({ listProjectsHandler: vi.fn() }));

const { poProject } = await import('../scm/routes/po-project');
const { mfgPurchaseOrders } = await import('../scm/routes/mfg-purchase-orders');
const CALLER = { id: '7', email: 'buyer@conts.test', app_metadata: {}, user_metadata: { name: 'Buyer' }, aud: 'authenticated', created_at: '' } as unknown as User;
const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (c, next) => { c.set('user', CALLER); c.set('companyId', 1); await next(); });
app.route('/', poProject);
app.route('/', mfgPurchaseOrders);

const send = async (method: string, path: string, body: Row) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, reason: (await res.json() as Row).reason };
};
/** Chooses a project for a PO, or for one of its lines. */
const choose = (poId: string, projectId: number | null, itemId?: string) => send('PUT', `/${poId}${itemId ? `/items/${itemId}` : ''}/project`, { projectId });
const OK = { status: 200, reason: undefined };
/** Hands in a claim, by default on the trips' PO, as the buyer's own for no project. */
const claim = (no: string, over: Row = {}, ...lines: Row[]) => {
  sb.tables.staff_receipts!.push({ id: no, company_id: 1, receipt_no: no, status: 'HANDED_IN', float_id: null, payback_pv_id: null, submitter_user_id: 'buyer', purchase_order_id: TRIPS, amount_sen: 44_330, ...over });
  sb.tables.staff_receipt_lines!.push(...(lines.length ? lines : [{}]).map((l, sort) => ({
    id: `${no}-${sort}`, receipt_id: no, department: 'shared', sub_department_id: 'company', unit_id: null, maintenance_issue_id: null, project_id: null,
    account_code: null, amount_sen: 44_330, description: 'Lalamove', sort, purchase_order_id: null, ...l,
  })));
};
const linesOf = (no: string) => sb.tables.staff_receipt_lines!.filter((l) => l.receipt_id === no).sort((a, b) => Number(a.sort) - Number(b.sort));
const split = (no: string) => linesOf(no).map((l) => [l.project_id, l.amount_sen]);
const notes = () => sb.tables.entity_audit_log!.filter((r) => r.entity_id !== null).map((r) => r.note);
/** What another person saves after this save has read the claims on the PO, and before it holds them. */
const meanwhile = (change: () => void) => {
  const real = sb.from;
  sb.from = (table) => {
    const query = real(table);
    if (table !== 'staff_receipts') return query;
    const update = query.update.bind(query);
    query.update = (patch: Row) => { sb.from = real; change(); return update(patch); };
    return query;
  };
};

beforeEach(() => { sb = world(); });

describe('a claim nobody pays yet', () => {
  it('is for the project its PO is given, under that project’s department, and the PO’s history says so', async () => {
    claim('CLM-1');
    expect(await choose(TRIPS, BLOSSOM)).toEqual(OK);
    expect(linesOf('CLM-1')).toHaveLength(1);
    expect(linesOf('CLM-1')[0]).toMatchObject({ project_id: BLOSSOM, department: 'supply', sub_department_id: 'dream-crafter', amount_sen: 44_330, description: 'Lalamove', sort: 0 });
    expect(sb.tables.grns![0]!.project_id).toBe(BLOSSOM);
    expect(notes()).toEqual(['Claims not paid yet that went with it: CLM-1']);
  });

  it('is split over the projects the PO’s lines are given one after another, and is one line again when they are for one', async () => {
    claim('CLM-1');
    expect(await choose(TRIPS, BLOSSOM, TRIP_1)).toEqual(OK);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 23_570], [null, 20_760]]);
    expect(await choose(TRIPS, CEDAR, TRIP_2)).toEqual(OK);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 23_570], [CEDAR, 5_650], [null, 15_110]]);
    expect(linesOf('CLM-1').map((l) => [l.sort, l.sub_department_id])).toEqual([[0, 'dream-crafter'], [1, 'the-conts'], [2, 'company']]);
    expect(await choose(TRIPS, BLOSSOM, TRIP_3)).toEqual(OK);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 38_680], [CEDAR, 5_650]]);
    expect(await choose(TRIPS, BLOSSOM, TRIP_2)).toEqual(OK);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 44_330]]);
    expect(notes()[0]).toBe('Line edited: TRIP. Claims not paid yet that went with it: CLM-1');
  });

  it('that paid part of the PO is split in proportion, to the sen', async () => {
    claim('CLM-1', { amount_sen: 10_001 }, { amount_sen: 10_001 });
    await choose(TRIPS, BLOSSOM, TRIP_1);
    await choose(TRIPS, CEDAR);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 5_317], [CEDAR, 4_684]]);
  });

  it('that paid for one of the PO’s projects goes only where that project’s lines go', async () => {
    await choose(TRIPS, CEDAR);
    await choose(TRIPS, BLOSSOM, TRIP_1);
    claim('CLM-1', { amount_sen: 23_570 }, { amount_sen: 23_570, project_id: BLOSSOM, department: 'supply', sub_department_id: 'dream-crafter' });
    await choose(TRIPS, FIT_OUT, TRIP_2);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 23_570]]);
    await choose(TRIPS, null, TRIP_1);
    expect(split('CLM-1')).toEqual([[CEDAR, 23_570]]);
  });

  it('that paid several POs moves what it paid on this one', async () => {
    claim('CLM-1', { purchase_order_id: null, amount_sen: 54_330 },
      { purchase_order_id: TRIPS, description: 'TC-PO-2612-093' }, { purchase_order_id: PANELS, amount_sen: 10_000, description: 'TC-PO-2612-094' });
    await choose(TRIPS, BLOSSOM);
    expect(linesOf('CLM-1').map((l) => [l.purchase_order_id, l.project_id, l.amount_sen, l.description])).toEqual([
      [TRIPS, BLOSSOM, 44_330, 'TC-PO-2612-093'], [PANELS, null, 10_000, 'TC-PO-2612-094'],
    ]);
  });

  it('goes with a line changed in the PO’s editor: named for a project there, then linked to a sales order of another', async () => {
    claim('CLM-1', { purchase_order_id: PANELS });
    expect(await send('PATCH', `/${PANELS}/items/${PANEL}`, { projectId: BLOSSOM })).toEqual(OK);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 44_330]]);
    expect(await send('PATCH', `/${PANELS}/items/${PANEL}`, { soItemId: 'so-line' })).toEqual(OK);
    expect(split('CLM-1')).toEqual([[CEDAR, 44_330]]);
    expect(notes()).toEqual(Array(2).fill('Line edited: TRIP. Claims not paid yet that went with it: CLM-1'));
  });

  it('keeps a line a person put on a unit, a job or another project', async () => {
    claim('CLM-1', { amount_sen: 1_100 }, { amount_sen: 100, unit_id: 'A-12-01' }, { amount_sen: 100, unit_id: 'A-12-01' }, { amount_sen: 200, maintenance_issue_id: 'job-1' },
      { amount_sen: 300, project_id: FIT_OUT, department: 'rental', sub_department_id: 'rental' }, { amount_sen: 400 });
    await choose(TRIPS, BLOSSOM);
    expect(split('CLM-1')).toEqual([[null, 100], [null, 100], [null, 200], [FIT_OUT, 300], [BLOSSOM, 400]]);
  });

  it('keeps its department when that fits the project, and starts again from its person’s when the project is taken away', async () => {
    claim('CLM-1', {}, { department: 'rental', sub_department_id: 'maintenance' });
    await choose(TRIPS, FIT_OUT);
    expect(linesOf('CLM-1')[0]).toMatchObject({ project_id: FIT_OUT, department: 'rental', sub_department_id: 'maintenance' });
    await choose(TRIPS, BLOSSOM);
    expect(linesOf('CLM-1')[0]).toMatchObject({ project_id: BLOSSOM, department: 'supply', sub_department_id: 'dream-crafter' });
    await choose(TRIPS, null);
    expect(linesOf('CLM-1')[0]).toMatchObject({ project_id: null, department: 'shared', sub_department_id: 'company' });
  });

  it('handed in before claims followed, on a PO given its project since, goes with it at the next change', async () => {
    sb.tables.purchase_orders![0]!.project_id = BLOSSOM;
    claim('CLM-1');
    claim('CLM-2', { status: 'CHECKED' });
    await choose(TRIPS, CEDAR, TRIP_2);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 38_680], [CEDAR, 5_650]]);
    expect(split('CLM-2')).toEqual([[null, 44_330]]);
  });

  it('on a PO with no lines yet goes with the PO', async () => {
    claim('CLM-1', { purchase_order_id: BARE });
    await choose(BARE, BLOSSOM);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 44_330]]);
  });

  it('is one handed in, or checked with no voucher on it; the rest stay as they were paid', async () => {
    claim('HANDED-IN'); claim('ON-A-FLOAT', { float_id: 'float-1', submitter_user_id: 'technician' }); claim('VOUCHER-CANCELLED', { status: 'CHECKED' });
    claim('ON-A-VOUCHER', { status: 'CHECKED', payback_pv_id: 'pv-1' }); claim('BOOKED-ON-A-FLOAT', { status: 'CHECKED', float_id: 'float-1' });
    for (const status of ['TOPPED_UP', 'PAID_BACK', 'REJECTED', 'REPAID', 'WRITTEN_OFF', 'REPLACED']) claim(status, { status });
    await choose(TRIPS, BLOSSOM);
    const moved = sb.tables.staff_receipt_lines!.filter((l) => l.project_id === BLOSSOM).map((l) => l.receipt_id);
    expect(moved).toEqual(['HANDED-IN', 'ON-A-FLOAT', 'VOUCHER-CANCELLED']);
    expect(sb.tables.staff_receipt_lines).toHaveLength(11);
    expect(notes()).toEqual(['Claims not paid yet that went with it: HANDED-IN, ON-A-FLOAT, VOUCHER-CANCELLED']);
  });

  it('is left alone when it is paid, or turned down, a moment before the PO is saved', async () => {
    for (const now of [{ status: 'CHECKED', payback_pv_id: 'pv-1' }, { status: 'REJECTED' }]) {
      sb = world();
      claim('CLM-1');
      meanwhile(() => Object.assign(sb.tables.staff_receipts![0]!, now));
      expect(await choose(TRIPS, BLOSSOM)).toEqual(OK);
      expect(sb.tables.purchase_orders![0]!.project_id).toBe(BLOSSOM);
      expect(split('CLM-1')).toEqual([[null, 44_330]]);
    }
  });

  it('goes from where another person’s change to the PO left it a moment before', async () => {
    claim('CLM-1');
    meanwhile(() => {
      sb.tables.purchase_order_items![0]!.project_id = BLOSSOM;
      const [rest] = sb.tables.staff_receipt_lines!;
      Object.assign(rest!, { amount_sen: 20_760, sort: 1 });
      sb.tables.staff_receipt_lines!.push({ ...rest, id: 'CLM-1-trip-1', project_id: BLOSSOM, amount_sen: 23_570, sort: 0 });
    });
    expect(await choose(TRIPS, CEDAR, TRIP_2)).toEqual(OK);
    expect(split('CLM-1')).toEqual([[BLOSSOM, 23_570], [CEDAR, 5_650], [null, 15_110]]);
  });

  it('that cannot be moved keeps the PO where it is, and nothing is saved', async () => {
    claim('CLM-1');
    const real = sb.from;
    sb.from = (table) => {
      const query = real(table);
      if (table === 'staff_receipt_lines') query.insert = () => Promise.resolve({ data: null, error: { message: 'no room' } });
      return query;
    };
    expect(await choose(TRIPS, BLOSSOM)).toEqual({ status: 500, reason: 'no room' });
    expect(sb.tables.purchase_orders![0]!.project_id).toBeNull();
    expect(sb.tables.grns![0]!.project_id).toBeNull();
    expect(split('CLM-1')).toEqual([[null, 44_330]]);
    expect(notes()).toEqual([]);
  });
});
