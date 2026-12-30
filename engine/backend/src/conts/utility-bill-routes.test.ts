/* Scanned utility bills (plan docs/superpowers/plans/2026-11-02-utility-bill-scan.md Tasks 1-2). Pinned:
     · a page is read for office staff only, and says so when reading is not set up;
     · one payment request per provider per scan: one Rental line per bill with its unit, no account, total = the bills;
       the provider's supplier when one is on the list, else the payee to check; the same scan twice is one request. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { asCopies, fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { myClaimsRouter } from './my-claims-routes';
import type { Staff } from './staff-identity';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

const CO = 1;
const FIN: Staff = { userId: 'u-fin', name: 'Mei', email: 'f@x', departmentId: 'fin', side: 'both', role: 'finance', field: false };
const TECH: Staff = { userId: 'u-tech', name: 'Ah Wai', email: 't@x', departmentId: 'maint', side: 'conts', role: 'technician', field: true };
const PNG = { name: 'p.png', mime: 'image/png', dataBase64: btoa('png-bytes') };

const world = () => publicTablesOnly(fakeSb({
  payment_requests: [], payment_request_lines: [], payment_request_files: [],
  suppliers: [{ id: 'S-IWK', company_id: CO, code: '400-I001', name: 'INDAH WATER KONSORTIUM SDN BHD' }, { id: 'S-X', company_id: 2, code: '400-T001', name: 'TNB' }],
  conts_units: [{ id: 'U1', building: 'Skyline', unit_number: 'C15-13' }, { id: 'U2', building: 'Agile', unit_number: 'C37-13A' }],
}), ['conts_units']);

const bucket = () => { const m = new Map<string, ArrayBuffer>(); return { m, put: async (k: string, v: ArrayBuffer) => { m.set(k, v); }, get: async (k: string) => (m.has(k) ? { body: m.get(k) } : null), delete: async (k: string) => { m.delete(k); } }; };
const appFor = (sb: ReturnType<typeof world>, staff: Staff) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('staff', staff); await next(); });
  a.route('/', myClaimsRouter('forward'));
  return a;
};
const post = (a: Hono<any>, path: string, body: unknown, env: Record<string, unknown> = { SLIPS: bucket() }) =>
  a.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, env);

const BILLS = [
  { unitId: 'U1', kind: 'electricity', billMonth: '2026-10', accountNo: '2104010945XX02', amountSen: 13_118 },
  { unitId: 'U2', kind: 'electricity', billMonth: '2026-10', accountNo: '2200118899XX11', amountSen: 4_510 },
];
const ask = (a: Hono<any>, over: Record<string, unknown> = {}) => post(a, '/utility-bills/payment-request', { provider: 'TNB', scanBatchId: 'B1', bills: BILLS, ...over });

describe('reading a page', () => {
  test('field staff are refused; without a key it says reading is not set up', async () => {
    const sb = world();
    expect((await post(appFor(sb, TECH), '/utility-bills/read', { file: PNG }, { SLIPS: bucket(), ANTHROPIC_API_KEY: 'k' })).status).toBe(403);
    const r = await post(appFor(sb, FIN), '/utility-bills/read', { file: PNG });
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ error: 'SCAN_NOT_SET_UP' });
  });
  test('a file that is not a photo or a PDF is refused before any call', async () => {
    const r = await post(appFor(world(), FIN), '/utility-bills/read', { file: { name: 'a.txt', mime: 'text/plain', dataBase64: btoa('x') } }, { ANTHROPIC_API_KEY: 'k' });
    expect(r.status).toBe(400);
  });
});

describe("a provider's supplier on the list (chew, 16 Nov 2026)", () => {
  test('long names on the bill find the short names on the list, and the other way round; two alike find none', async () => {
    const { providerSupplier } = await import('./utility-bill-routes');
    const list = (...names: string[]) => names.map((name, i) => ({ id: `S${i}`, name }));
    expect(providerSupplier('Tenaga Nasional Berhad', list('TNB', 'ACE HARDWARE'))?.name).toBe('TNB');
    expect(providerSupplier('Tenaga Nasional Berhad', list('TENAGA NASIONAL BHD'))?.name).toBe('TENAGA NASIONAL BHD');
    expect(providerSupplier('TNB', list('Tenaga Nasional Berhad'))?.name).toBe('Tenaga Nasional Berhad');
    expect(providerSupplier('Perbadanan Pengurusan Skyline Residence', list('MC SKYLINE RESIDENCE', 'MC AGILE'))?.name).toBe('MC SKYLINE RESIDENCE');
    expect(providerSupplier('Joint Management Body Agile Bukit Bintang', list('JMB AGILE BUKIT BINTANG'))?.name).toBe('JMB AGILE BUKIT BINTANG');
    expect(providerSupplier('Skyline Residence Management Office', list('SKYLINE RESIDENCE', 'ACE'))?.name).toBe('SKYLINE RESIDENCE');
    expect(providerSupplier('Indah Water', list('INDAH WATER KONSORTIUM SDN BHD'))?.name).toBe('INDAH WATER KONSORTIUM SDN BHD');
    expect(providerSupplier('TIME', list('OVERTIME TRADING'))).toBeNull();
    expect(providerSupplier('Skyline', list('SKYLINE RESIDENCE', 'SKYLINE MALL'))).toBeNull();
  });
});

describe('a payment request for a provider', () => {
  test('one request, one Rental line per bill with its unit, no account, total = the bills', async () => {
    const sb = world();
    const r = await ask(appFor(sb, FIN));
    expect(r.status, await r.clone().text()).toBe(201);
    expect(await r.json()).toMatchObject({ amountSen: 17_628 });
    expect(sb.tables.payment_requests).toHaveLength(1);
    expect(sb.tables.payment_requests[0]).toMatchObject({ type: 'PAYMENT', amount_sen: 17_628, payee_name: 'TNB', payee_to_check: true, supplier_id: null, requester_user_id: 'u-fin', source_key: 'utility:B1:TNB', status: 'SUBMITTED' });
    expect(sb.tables.payment_request_lines.map(l => [l.department, l.unit_id, l.account_code, l.amount_sen, l.description])).toEqual([
      ['rental', 'U1', null, 13_118, 'Electricity 2026-10 2104010945XX02'],
      ['rental', 'U2', null, 4_510, 'Electricity 2026-10 2200118899XX11'],
    ]);
  });
  test("each line starts on its kind's accrual account, when the chart has it (chew, 16 Nov 2026)", async () => {
    const sb = world();
    sb.tables.accounts = [{ company_id: CO, account_code: '420-0010', is_active: true }, { company_id: CO, account_code: '420-0020', is_active: true }];
    expect((await ask(appFor(sb, FIN), { bills: [BILLS[0], { ...BILLS[1], kind: 'sewerage' }] })).status).toBe(201);
    expect(sb.tables.payment_request_lines.map(l => l.account_code)).toEqual(['420-0010', null]);
  });
  test("each line keeps its bill's date, the day its expense is booked on; a date that is not one is dropped", async () => {
    const sb = world();
    expect((await ask(appFor(sb, FIN), { bills: [{ ...BILLS[0], billDate: '2026-10-24' }, { ...BILLS[1], billDate: '24/10/2026' }] })).status).toBe(201);
    expect(sb.tables.payment_request_lines.map(l => l.bill_date)).toEqual(['2026-10-24', null]);
  });
  test("the provider's supplier when one is on the list (this company's only)", async () => {
    const sb = world();
    expect((await ask(appFor(sb, FIN), { provider: 'Indah Water', bills: [{ ...BILLS[0], kind: 'sewerage' }] })).status).toBe(201);
    expect(sb.tables.payment_requests[0]).toMatchObject({ supplier_id: 'S-IWK', payee_name: 'INDAH WATER KONSORTIUM SDN BHD', payee_to_check: false });
  });
  test('the same scan and provider twice is one request; files are optional and kept when sent', async () => {
    const sb = world();
    const a = appFor(sb, FIN);
    const first = await (await ask(a, { files: [PNG] })).json() as { requestNo: string };
    const again = await ask(a);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ requestNo: first.requestNo });
    expect(sb.tables.payment_requests).toHaveLength(1);
    expect(sb.tables.payment_request_files).toHaveLength(1);
  });
  test('refused: field staff, no bills, a bill with no unit or amount, a unit that does not exist', async () => {
    const sb = world();
    expect((await ask(appFor(sb, TECH))).status).toBe(403);
    expect((await ask(appFor(sb, FIN), { bills: [] })).status).toBe(422);
    expect((await ask(appFor(sb, FIN), { bills: [{ ...BILLS[0], unitId: '' }] })).status).toBe(422);
    expect((await ask(appFor(sb, FIN), { bills: [{ ...BILLS[0], amountSen: 0 }] })).status).toBe(422);
    expect((await ask(appFor(sb, FIN), { bills: [{ ...BILLS[0], unitId: 'NOPE' }] })).status).toBe(422);
    expect((await ask(appFor(sb, FIN), { scanBatchId: '' })).status).toBe(422);
    expect(sb.tables.payment_requests).toHaveLength(0);
  });
});

describe('a withdrawn or rejected utility request is sent again with its bills as they are now (chew, 13 Nov 2026)', () => {
  const again = (a: Hono<any>, id: string, bills: unknown) => post(a, `/utility-bills/payment-request/${id}/resubmit`, { bills });
  const sent = async (sb: ReturnType<typeof world>) => (await (await ask(appFor(sb, FIN))).json()) as { id: string; requestNo: string };

  test('the same request and number, a line per bill as it is now, the new total, back with finance; a rejection reason stays', async () => {
    const sb = world();
    const first = await sent(sb);
    Object.assign(sb.tables.payment_requests[0], { status: 'REJECTED', reason: 'C37-13A is 45.10, not 4.51', decided_by: 'Chew' });
    const fixed = [BILLS[0], { ...BILLS[1], amountSen: 45_100 }];
    const r = await again(appFor(sb, FIN), first.id, fixed);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: first.id, requestNo: first.requestNo, amountSen: 13_118 + 45_100 });
    expect(sb.tables.payment_requests).toHaveLength(1);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: 58_218, reason: 'C37-13A is 45.10, not 4.51', decided_by: 'Chew' });
    expect(sb.tables.payment_request_lines.map((l: any) => [l.unit_id, l.amount_sen, l.department])).toEqual([['U1', 13_118, 'rental'], ['U2', 45_100, 'rental']]);
  });

  test('a bill taken off (owner paid, deleted) leaves its line; withdrawn by the person who sent it works the same', async () => {
    const sb = world();
    const first = await sent(sb);
    sb.tables.payment_requests[0].status = 'WITHDRAWN';
    expect((await again(appFor(sb, FIN), first.id, [BILLS[0]])).status).toBe(200);
    expect(sb.tables.payment_request_lines.map((l: any) => l.unit_id)).toEqual(['U1']);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: 13_118 });
  });

  test('two people press Send again at once: one goes, the other is told; one set of lines (review, 13 Nov 2026)', async () => {
    const sb = world();
    const first = await sent(sb);
    Object.assign(sb.tables.payment_requests[0], { status: 'REJECTED', updated_at: '2026-11-13T01:00:00.000Z' });
    const OPS: Staff = { userId: 'u-ops', name: 'Wei Wen', email: 'o@x', departmentId: 'ops', side: 'both', role: 'operations_staff', field: false };
    const copyApp = (staff: Staff) => { const a = new Hono<{ Variables: Record<string, unknown> }>(); a.use('*', async (c, next) => { c.set('supabase', asCopies(sb)); c.set('companyId', CO); c.set('staff', staff); await next(); }); a.route('/', myClaimsRouter('forward')); return a; };
    const fixed = [BILLS[0], { ...BILLS[1], amountSen: 45_100 }];
    const [ra, rb] = await Promise.all([again(copyApp(FIN), first.id, fixed), again(copyApp(OPS), first.id, fixed)]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    expect(sb.tables.payment_request_lines).toHaveLength(2);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: 58_218 });
  });

  test('refused: still with finance, not a utility request, field staff, no bills, a unit that does not exist; nothing changes', async () => {
    const sb = world();
    const first = await sent(sb);
    expect((await again(appFor(sb, FIN), first.id, BILLS)).status).toBe(409);
    sb.tables.payment_requests[0].status = 'WITHDRAWN';
    expect((await again(appFor(sb, TECH), first.id, BILLS)).status).toBe(403);
    expect((await again(appFor(sb, FIN), first.id, [])).status).toBe(422);
    expect((await again(appFor(sb, FIN), first.id, [{ ...BILLS[0], unitId: 'NOPE' }])).status).toBe(422);
    sb.tables.payment_requests.push({ id: 'R-OTHER', company_id: CO, request_no: 'PRQ-2611-0002', status: 'WITHDRAWN', source_key: null, amount_sen: 100 });
    expect((await again(appFor(sb, FIN), 'R-OTHER', BILLS)).status).toBe(404);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'WITHDRAWN', amount_sen: 17_628 });
    expect(sb.tables.payment_request_lines).toHaveLength(2);
  });

  describe("a changed bill's new page goes with it (owner, 30 Dec 2026)", () => {
    const NEW = { ...PNG, name: 'new.png', dataBase64: btoa('new-bytes') };
    /* A bill sent with its page on 1 Nov 2026, which finance rejected. */
    const rejected = async () => {
      const sb = world(), box = bucket();
      const first = await (await post(appFor(sb, FIN), '/utility-bills/payment-request', { provider: 'TNB', scanBatchId: 'B1', bills: [BILLS[0]], files: [PNG] }, { SLIPS: box })).json() as { id: string; requestNo: string };
      Object.assign(sb.tables.payment_requests[0], { status: 'REJECTED', reason: 'New update', decided_by: 'Mei' });
      sb.tables.payment_request_files[0].created_at = '2026-11-01T02:00:00.000Z';
      const send = (over: Record<string, unknown>, db: unknown = sb) => post(appFor(db as typeof sb, FIN), `/utility-bills/payment-request/${first.id}/resubmit`, { bills: [{ ...BILLS[0], amountSen: 15_200, dueDate: '2026-12-28' }], ...over }, { SLIPS: box });
      return { sb, box, first, send, names: () => sb.tables.payment_request_files.map((f: any) => f.file_name), keys: () => sb.tables.payment_request_files.map((f: any) => f.r2_key) };
    };

    test('the new page takes the place of the old one, on the request and in the store; the amount and the due date are the new ones', async () => {
      const w = await rejected();
      const r = await w.send({ files: [NEW] });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ id: w.first.id, requestNo: w.first.requestNo, amountSen: 15_200 });
      expect(w.names()).toEqual(['new.png']);
      expect([...w.box.m.keys()]).toEqual(w.keys());
      expect(w.sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: 15_200, wanted_on: '2026-12-28' });
    });
    test('sent with no page, it keeps the one it has', async () => {
      const w = await rejected();
      expect((await w.send({})).status).toBe(200);
      expect(w.names()).toEqual(['p.png']);
      expect(w.box.m.size).toBe(1);
    });
    test('a page sent along just in case: taken when it was uploaded after the one it has, left out when it was not', async () => {
      const newer = await rejected();
      expect((await newer.send({ files: [NEW], filesAt: '2026-12-30T03:00:00.000Z' })).status).toBe(200);
      expect(newer.names()).toEqual(['new.png']);
      const older = await rejected();
      expect((await older.send({ files: [NEW], filesAt: '2026-10-31T03:00:00.000Z' })).status).toBe(200);
      expect(older.names()).toEqual(['p.png']);
      expect(older.box.m.size).toBe(1);
    });
    test('a send that stops halfway leaves the request as it came back, with the page it had', async () => {
      const w = await rejected();
      const down = { ...w.sb, from: (t: string) => (t === 'payment_request_lines' ? { ...w.sb.from(t), insert: async () => ({ error: { message: 'down' } }) } : w.sb.from(t)) };
      expect((await w.send({ files: [NEW] }, down)).status).toBe(500);
      expect(w.sb.tables.payment_requests[0]).toMatchObject({ status: 'REJECTED' });
      expect(w.names()).toEqual(['p.png']);
      expect([...w.box.m.keys()]).toEqual(w.keys());
    });
    test('the old page is thrown away only once it is off the request', async () => {
      const w = await rejected();
      const stuck = { ...w.sb, from: (t: string) => (t === 'payment_request_files' ? { ...w.sb.from(t), delete: () => ({ in: async () => ({ error: { message: 'down' } }) }) } : w.sb.from(t)) };
      expect((await w.send({ files: [NEW] }, stuck)).status).toBe(200);
      expect(w.names()).toEqual(['p.png', 'new.png']);
      expect([...w.box.m.keys()]).toEqual(w.keys());
    });
    test('a file that is no photo or PDF is refused before anything changes', async () => {
      const w = await rejected();
      expect((await w.send({ files: [{ name: 'a.txt', mime: 'text/plain', dataBase64: btoa('x') }] })).status).toBe(400);
      expect(w.sb.tables.payment_requests[0]).toMatchObject({ status: 'REJECTED' });
      expect(w.names()).toEqual(['p.png']);
    });
  });
});

import { earliestDue } from './utility-bill-routes';
describe('the request is wanted by its earliest due date (chew, 18 Nov 2026)', () => {
  const line = (dueDate: string | null) => ({ unitId: 'u', amountSen: 100, sort: 0, description: 'Electricity', kind: 'electricity', billDate: null, dueDate });
  test('the soonest of the bills that print one', () => {
    expect(earliestDue([line('2026-12-09'), line(null), line('2026-12-03')])).toBe('2026-12-03');
  });
  test('none when no bill prints one', () => {
    expect(earliestDue([line(null)])).toBeNull();
  });
});

describe('a waiting utility request takes its changed bills until it is paid (chew, 19 Nov 2026)', () => {
  const change = (a: Hono<any>, id: string, bills: unknown) => post(a, `/utility-bills/payment-request/${id}/bills`, { bills });
  const sent = async (sb: ReturnType<typeof world>) => (await (await ask(appFor(sb, FIN))).json()) as { id: string; requestNo: string };

  test('same number, still waiting, the new lines and total', async () => {
    const sb = world();
    const first = await sent(sb);
    const r = await change(appFor(sb, FIN), first.id, [BILLS[0], { ...BILLS[1], amountSen: 45_100 }]);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: first.id, requestNo: first.requestNo, amountSen: 13_118 + 45_100, filesAdded: 0 });
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: 58_218 });
    expect(sb.tables.payment_request_lines.map((l: any) => [l.unit_id, l.amount_sen])).toEqual([['U1', 13_118], ['U2', 45_100]]);
  });
  test('a request with no file takes the remaining bill page; one with files keeps its own (chew, 20 Nov 2026)', async () => {
    const sb = world();
    const first = await sent(sb);
    const one = await post(appFor(sb, FIN), `/utility-bills/payment-request/${first.id}/bills`, { bills: [BILLS[0]], files: [PNG] });
    expect(await one.json()).toMatchObject({ amountSen: 13_118, filesAdded: 1 });
    expect(sb.tables.payment_request_files.filter((f: any) => f.request_id === first.id)).toHaveLength(1);
    const again = await post(appFor(sb, FIN), `/utility-bills/payment-request/${first.id}/bills`, { bills: [BILLS[0]], files: [PNG] });
    expect(await again.json()).toMatchObject({ filesAdded: 0 });
    expect(sb.tables.payment_request_files.filter((f: any) => f.request_id === first.id)).toHaveLength(1);
  });
  test('refused once a voucher is on it, once it is no longer waiting, and for field staff', async () => {
    const sb = world();
    const first = await sent(sb);
    expect((await change(appFor(sb, TECH), first.id, BILLS)).status).toBe(403);
    sb.tables.payment_vouchers = [{ id: 'PV1', company_id: 1, pv_number: 'PV-2611-001', status: 'DRAFT', submitted_at: null, payment_request_id: first.id }];
    sb.tables.payment_voucher_lines ??= [];
    const pv = await change(appFor(sb, FIN), first.id, BILLS);
    expect(pv.status).toBe(409);
    expect(((await pv.json()) as { error: string }).error).toBe('has_voucher');
    sb.tables.payment_vouchers[0].status = 'CANCELLED';
    sb.tables.payment_requests[0].status = 'PAID';
    expect((await change(appFor(sb, FIN), first.id, BILLS)).status).toBe(409);
  });
});

describe('a waiting utility request taken back by the office when the owner paid the bill (chew, 20 Nov 2026)', () => {
  const sent = async (sb: ReturnType<typeof world>) => (await (await ask(appFor(sb, FIN))).json()) as { id: string; requestNo: string };
  const OTHER: Staff = { ...FIN, userId: 'u-fin-2', name: 'Lim' };
  test('anyone in the office takes it back, not only the person who sent it; again changes nothing', async () => {
    const sb = world();
    const first = await sent(sb);
    const r = await post(appFor(sb, OTHER), `/utility-bills/payment-request/${first.id}/withdraw`, {});
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: first.id, requestNo: first.requestNo, status: 'WITHDRAWN' });
    expect(sb.tables.payment_requests[0].status).toBe('WITHDRAWN');
    expect((await post(appFor(sb, OTHER), `/utility-bills/payment-request/${first.id}/withdraw`, {})).status).toBe(200);
  });
  test('refused for field staff, once a voucher is on it, and once it is being paid', async () => {
    const sb = world();
    const first = await sent(sb);
    expect((await post(appFor(sb, TECH), `/utility-bills/payment-request/${first.id}/withdraw`, {})).status).toBe(403);
    sb.tables.payment_vouchers = [{ id: 'PV1', company_id: 1, pv_number: 'PV-2611-001', status: 'DRAFT', submitted_at: null, payment_request_id: first.id }];
    sb.tables.payment_voucher_lines ??= [];
    const pv = await post(appFor(sb, FIN), `/utility-bills/payment-request/${first.id}/withdraw`, {});
    expect(pv.status).toBe(409);
    expect(((await pv.json()) as { error: string }).error).toBe('has_voucher');
    sb.tables.payment_vouchers[0].status = 'CANCELLED';
    sb.tables.payment_requests[0].status = 'PART_PAID';
    expect((await post(appFor(sb, FIN), `/utility-bills/payment-request/${first.id}/withdraw`, {})).status).toBe(409);
    expect(sb.tables.payment_requests[0].status).toBe('PART_PAID');
  });
});

describe("a bill's cost from the day it is sent (chew: 水电费的月份就跟回正确的月份，付款就跟回付款的月份)", () => {
  const books = () => {
    const sb = world();
    sb.tables.accounts = ['420-0010', '650-0020'].map(code => ({ company_id: CO, account_code: code, account_name: code, account_type: 'X', parent_code: null, is_active: true }));
    sb.tables.acc_company_settings = [{ company_id: CO, ledger_start_date: null, fiscal_year_end_month: 8 }];
    return sb;
  };
  const live = (sb: ReturnType<typeof world>) => sb.tables.journal_entries.filter(j => j.source_type === 'UTA' && !j.reversed).map(j => [j.source_doc_no, j.entry_date]);
  test("sent: booked against the accrual in the bill's month; taken back: reversed on its own day", async () => {
    const sb = books();
    const r = await ask(appFor(sb, FIN), { bills: [{ ...BILLS[0], billDate: '2026-10-31' }, { ...BILLS[1], billDate: '2026-11-14' }] });
    expect(r.status).toBe(201);
    const { id, requestNo } = await r.json() as { id: string; requestNo: string };
    expect(live(sb)).toEqual([[`${requestNo}/2026-10-31`, '2026-10-31']]);
    expect(sb.tables.journal_entry_lines.map(l => [l.account_code, l.debit_sen, l.credit_sen, l.unit_id])).toEqual([
      ['650-0020', 13_118, 0, 'U1'], ['420-0010', 0, 13_118, 'U1'], ['650-0020', 4_510, 0, 'U2'], ['420-0010', 0, 4_510, 'U2'],
    ]);
    expect((await post(appFor(sb, FIN), `/utility-bills/payment-request/${id}/withdraw`, {})).status).toBe(200);
    expect(live(sb)).toEqual([]);
    expect(sb.tables.journal_entries.filter(j => j.source_type === 'UTA_REVERSAL').map(j => j.entry_date)).toEqual(['2026-10-31']);
  });
});
