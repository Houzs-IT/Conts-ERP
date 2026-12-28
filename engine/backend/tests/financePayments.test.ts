/* Maintenance spend's second kind: what finance paid itself on 650-0120, and Charge owner on it (chew, 4 Dec 2026:
   "2. 我这边直接做付款的", "那边他们会计算要 charge 多少，或者说直接fully cover by owner", "每笔让财务自己选"). Pinned:
     · a payment is a debit on 650-0120 of a voucher, an AP invoice or an AutoCount journal, in the month; a credit,
       another account, a staff claim's journal (CLM), another month or company is not;
     · a voucher that pays a staff claim (or a petty cash float) is the first kind's, and is left out;
     · a reversed journal is listed only while it carries a charge;
     · nothing before November 2026;
     · each row: what was paid for (without the voucher's own number), who was paid, the line's unit, the units whose
       owner already pays the payment request back, and the charges with where they went;
     · before 0440 the payments are listed and nothing can be charged;
     · Charge owner replaces a line's charges through scm.set_ledger_owner_charges, and refuses what the database
       would: a line that is not finance's payment, a reversed one, a staff claim's voucher, a unit whose owner pays the
       request back, a unit not in Property OS; it passes the database's own refusals on. More than the line is a
       markup, and charged (0444: "这个我要可以markup");
     · who charged what is kept in the audit log; the handler wants Petty cash's edit and a well-formed list. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { FINANCE_FROM, financePayments, paidToOf, readCharges, setFinanceCharges, whatOf } from '../src/conts/finance-payments';

const CO = 1;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const gl = (n: number, je: string, date: string, source: string, doc: string, debit: number, over: Row = {}): Row => ({
  line_id: id(n), je_no: je, entry_date: date, source_type: source, source_doc_no: doc, line_no: 1, account_code: '650-0120',
  debit_sen: debit, credit_sen: 0, notes: null, reversed: false, company_id: CO, posted: true, ...over,
});
const GL = [
  gl(1, 'JE-2611-0191', '2026-11-04', 'ACJ', 'HPV-2611-082', 38985, { notes: 'SERVICE CHARGE NOV26', line_no: 6 }),
  gl(2, 'JE-2611-0191', '2026-11-04', 'ACJ', 'HPV-2611-082', 3899, { notes: 'SINKING FUND NOV26', line_no: 11 }),
  gl(3, 'JE-2611-0946', '2026-11-06', 'API', 'TC-API-2611-109', 36000, { notes: 'SERVICE A/C 1HP X3 @120' }),
  gl(4, 'JE-2611-0093', '2026-11-11', 'PV', 'TC-HPV-2611-016', 56720, { notes: 'SERVICE CHARGE AND SINKING FUND NOV26 - CONTINEW B16-05 — TC-HPV-2611-016' }),
  /* Not finance's payment to charge: a staff claim's voucher, a petty cash float's, a voucher with a claim's line. */
  gl(5, 'JE-2611-0500', '2026-11-12', 'PV', 'TC-HPV-2611-200', 5000),
  gl(6, 'JE-2611-0501', '2026-11-12', 'PV', 'TC-HPV-2611-201', 5000),
  gl(7, 'JE-2611-0502', '2026-11-12', 'PV', 'TC-HPV-2611-202', 5000),
  /* Not a payment here at all. */
  gl(8, 'JE-2611-0600', '2026-11-13', 'ACJ', 'PI-002600', 0, { credit_sen: 5000 }),
  gl(9, 'JE-2611-0601', '2026-11-13', 'ACJ', 'HPV-2611-300', 5000, { account_code: '650-0050' }),
  gl(10, 'JE-2611-0602', '2026-11-13', 'CLM', 'CLM-2611-005', 5000),
  gl(11, 'JE-2610-0100', '2026-10-20', 'ACJ', 'HPV-2610-001', 5000),
  gl(12, 'JE-2612-0001', '2026-12-01', 'ACJ', 'HPV-2612-001', 5000),
  gl(13, 'JE-2611-0700', '2026-11-14', 'ACJ', 'HPV-2611-400', 5000, { company_id: 2 }),
  /* Reversed: one carrying a charge (listed, to remove it), one not (left out). */
  gl(14, 'JE-2611-0800', '2026-11-15', 'API', 'TC-API-2611-150', 12000, { reversed: true }),
  gl(15, 'JE-2611-0801', '2026-11-15', 'ACJ', 'HPV-2611-500', 7000, { reversed: true }),
];
const REQ = 'req-aircon';

const world = (opts: { before0440?: boolean } = {}) => publicTablesOnly(fakeSb({
  v_gl_entries: GL,
  journal_entry_lines: [
    { id: id(1), unit_id: 'u-a4005' }, { id: id(2), unit_id: 'u-a4005' }, { id: id(3), unit_id: 'u-d1803' }, { id: id(4), unit_id: 'u-b1605' },
    { id: id(14), unit_id: 'u-d1803' }, { id: id(15), unit_id: null },
  ],
  journal_entries: [
    { id: 'j1', je_no: 'JE-2611-0191', company_id: CO, narration: 'AutoCount HPV-2611-082: BANK · LAW HUI SHAN (021002-06-0254)' },
    { id: 'j3', je_no: 'JE-2611-0946', company_id: CO, narration: 'AP invoice TC-API-2611-109 — SP CRYSTAL COOL ENTERPRISE' },
    { id: 'j4', je_no: 'JE-2611-0093', company_id: CO, narration: 'Payment voucher TC-HPV-2611-016 — PERBADANAN  PENGURUSAN RESIDENSI CONTINEW' },
  ],
  payment_vouchers: [
    { id: 'pv-016', company_id: CO, pv_number: 'TC-HPV-2611-016', payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null },
    { id: 'pv-200', company_id: CO, pv_number: 'TC-HPV-2611-200', payment_request_id: null, staff_receipt_id: 'r-claim', petty_cash_float_id: null },
    { id: 'pv-201', company_id: CO, pv_number: 'TC-HPV-2611-201', payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: 'f-1' },
    { id: 'pv-202', company_id: CO, pv_number: 'TC-HPV-2611-202', payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null },
  ],
  payment_voucher_lines: [
    { id: 'pvl-016', pv_id: 'pv-016', payment_request_id: null, staff_receipt_id: null },
    { id: 'pvl-202', pv_id: 'pv-202', payment_request_id: null, staff_receipt_id: 'r-claim-2' },
  ],
  ap_invoices: [{ id: 'ap-109', company_id: CO, invoice_number: 'TC-API-2611-109', payment_request_id: REQ }],
  payment_request_recoveries: [{ request_id: REQ, unit_id: 'u-b2203', amount_sen: 12000, adjustment_id: 'adj-1' }],
  ledger_owner_charges: [
    { line_id: id(1), unit_id: 'u-a4005', amount_sen: 38985, placement: 'o2', lands_in: '2026-11', set_by: 'u-fin', set_at: '2026-12-04T03:00:00Z', adjustment_id: 'a-1', expense_id: null },
    { line_id: id(14), unit_id: 'u-d1803', amount_sen: 12000, placement: 'deduction', lands_in: '2026-11', set_by: null, set_at: '2026-12-01T03:00:00Z', adjustment_id: null, expense_id: 'e-1' },
  ],
  conts_units: [
    { id: 'u-a4005', building: 'SKYLINE KL', unit_number: 'A40-05', unit_code: 'A-40-05' },
    { id: 'u-d1803', building: 'M VERTICA', unit_number: 'D-18-03', unit_code: null },
    { id: 'u-b1605', building: 'CONTINEW', unit_number: 'B16-05', unit_code: 'B-16-05 (B)' },
    { id: 'u-b2203', building: 'M VERTICA', unit_number: 'B-22-03A', unit_code: null },
    { id: 'u-c1513', building: 'SKYLINE KL', unit_number: 'C15-13', unit_code: 'C-15-13' },
  ],
  conts_staff: [{ id: 'u-fin', full_name: 'Finance Fiona' }],
}, opts.before0440 ? { ledger_owner_charges: ['line_id'] } : {}), ['conts_units', 'conts_staff']);
const tablesOf = (sb: unknown) => (sb as { tables: Record<string, Row[]> }).tables;

describe('what finance paid on 650-0120', () => {
  test("a line's description without the voucher's own number, and who was paid", () => {
    expect(whatOf('SERVICE CHARGE NOV26 - CONTINEW B16-05 — TC-HPV-2611-016', 'TC-HPV-2611-016')).toBe('SERVICE CHARGE NOV26 - CONTINEW B16-05');
    expect(whatOf('TOP UP GAS', 'TC-API-2611-110')).toBe('TOP UP GAS');
    expect(whatOf('  ', 'X')).toBeNull();
    expect(paidToOf('Payment voucher TC-HPV-2611-016 — PERBADANAN  PENGURUSAN RES')).toBe('PERBADANAN PENGURUSAN RES');
    expect(paidToOf('AP invoice TC-API-2611-109 — SP CRYSTAL COOL ENTERPRISE (016)')).toBe('SP CRYSTAL COOL ENTERPRISE (016)');
    expect(paidToOf('AutoCount HPV-2611-004: BANK · ASTRUM AMPANG SDN BHD')).toBe('ASTRUM AMPANG SDN BHD');
    expect(paidToOf('Opening balances')).toBeNull();
    expect(paidToOf(null)).toBeNull();
  });

  test("November's payments, each with its unit, who was paid, and its charges", async () => {
    const r = await financePayments(world(), CO, '2026-11');
    expect(r).toMatchObject({ account: '650-0120', listedFrom: FINANCE_FROM, listed: true, ready: true });
    expect(r.rows.map((x) => [x.docNo, x.amountSen, x.reversed])).toEqual([
      ['HPV-2611-082', 38985, false], ['HPV-2611-082', 3899, false], ['TC-API-2611-109', 36000, false],
      ['TC-HPV-2611-016', 56720, false], ['TC-API-2611-150', 12000, true],
    ]);
    const [service, sinking, aircon, continew, reversed] = r.rows;
    expect(service).toEqual({
      lineId: id(1), date: '2026-11-04', source: 'ACJ', docNo: 'HPV-2611-082', jeNo: 'JE-2611-0191', what: 'SERVICE CHARGE NOV26',
      paidTo: 'LAW HUI SHAN (021002-06-0254)', unitId: 'u-a4005', unitLabel: 'SKYLINE KL A-40-05', amountSen: 38985, reversed: false,
      requestRecoveries: [],
      charges: [{ unitId: 'u-a4005', unitLabel: 'SKYLINE KL A-40-05', amountSen: 38985, placement: 'o2', landsIn: '2026-11', setBy: 'Finance Fiona', setAt: '2026-12-04T03:00:00Z' }],
    });
    expect(sinking).toMatchObject({ what: 'SINKING FUND NOV26', charges: [] });
    /* The AP invoice's payment request already has B-22-03A's owner pay it back. */
    expect(aircon).toMatchObject({
      source: 'API', unitLabel: 'M VERTICA D-18-03', paidTo: 'SP CRYSTAL COOL ENTERPRISE',
      requestRecoveries: [{ unitId: 'u-b2203', unitLabel: 'M VERTICA B-22-03A', amountSen: 12000, charged: true }],
    });
    expect(continew).toMatchObject({ source: 'PV', what: 'SERVICE CHARGE AND SINKING FUND NOV26 - CONTINEW B16-05', paidTo: 'PERBADANAN PENGURUSAN RESIDENSI CONTINEW', unitLabel: 'CONTINEW B-16-05 (B)' });
    expect(reversed).toMatchObject({ reversed: true, charges: [{ unitId: 'u-d1803', placement: 'deduction', setBy: null }] });
    /* The reversed one is not a payment that stands; its charge still counts until it is removed. */
    expect(r.totals).toEqual({ lines: 4, amountSen: 38985 + 3899 + 36000 + 56720, chargedSen: 38985 + 12000 });
  });

  test('nothing before November 2026; December has its own', async () => {
    const oct = await financePayments(world(), CO, '2026-10');
    expect(oct).toMatchObject({ listed: false, rows: [], totals: { lines: 0, amountSen: 0, chargedSen: 0 } });
    expect((await financePayments(world(), CO, '2026-12')).rows.map((x) => x.docNo)).toEqual(['HPV-2612-001']);
  });

  test('a month with no payment opens, and asks the database for no made-up line id (experience walk, 26 Dec 2026)', async () => {
    /* line_id is a uuid: a real database refuses '-' for it, where this fake only compares text. So the test watches
       what is asked of ledger_owner_charges instead. */
    const asked: string[] = [];
    const base = world();
    const sb = { ...base, from: (t: string) => {
      const b = base.from(t) as { in: (c: string, v: unknown[]) => unknown };
      if (t === 'ledger_owner_charges') { const inner = b.in.bind(b); b.in = (c, v) => { asked.push(...v.map(String)); return inner(c, v); }; }
      return b;
    } } as typeof base;
    const r = await financePayments(sb, CO, '2027-01');
    expect(r).toMatchObject({ ready: true, rows: [] });
    expect(asked.filter((v) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))).toEqual([]);
  });

  test('before 0440: listed, and nothing can be charged', async () => {
    const r = await financePayments(world({ before0440: true }), CO, '2026-11');
    expect(r.ready).toBe(false);
    expect(r.rows.map((x) => x.docNo)).toEqual(['HPV-2611-082', 'HPV-2611-082', 'TC-API-2611-109', 'TC-HPV-2611-016']);
    expect(r.rows.every((x) => x.charges.length === 0)).toBe(true);
    /* With no payment that month, the read still says whether 0440 is in. */
    expect((await financePayments(world({ before0440: true }), CO, '2027-01')).ready).toBe(false);
  });
});

describe('Charge owner', () => {
  /** The database's function, as the fake can model it: a line's charges replaced by the ones sent. */
  const withRpc = (sb: ReturnType<typeof world>) => {
    (sb as unknown as { rpcHandlers: Record<string, (a: Record<string, unknown>) => unknown> }).rpcHandlers.set_ledger_owner_charges = (a) => {
      const t = tablesOf(sb);
      t.ledger_owner_charges = t.ledger_owner_charges.filter((c) => c.line_id !== a.p_line);
      for (const c of a.p_charges as Array<Record<string, unknown>>) {
        t.ledger_owner_charges.push({ line_id: a.p_line, ...c, lands_in: '2026-11', set_by: a.p_by, set_at: '2026-12-04T05:00:00Z' });
      }
      return t.ledger_owner_charges.filter((c) => c.line_id === a.p_line);
    };
    return sb;
  };
  const calls = (sb: unknown) => (sb as { rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> }).rpcCalls;

  test('reads what is sent: a unit, an amount, O2 or Add. ded., each unit once', () => {
    expect(readCharges([{ unitId: 'u-1', amountSen: 100, placement: 'o2' }, { unitId: 'u-2', amountSen: 5, placement: 'deduction' }]))
      .toEqual({ ok: true, charges: [{ unitId: 'u-1', amountSen: 100, placement: 'o2' }, { unitId: 'u-2', amountSen: 5, placement: 'deduction' }] });
    expect(readCharges([])).toEqual({ ok: true, charges: [] });
    expect(readCharges(null)).toMatchObject({ ok: false });
    expect(readCharges([{ unitId: '', amountSen: 100, placement: 'o2' }])).toMatchObject({ ok: false, message: expect.stringContaining('unit') });
    expect(readCharges([{ unitId: 'u-1', amountSen: 0, placement: 'o2' }])).toMatchObject({ ok: false, message: expect.stringContaining('RM 0.00') });
    expect(readCharges([{ unitId: 'u-1', amountSen: 1.5, placement: 'o2' }])).toMatchObject({ ok: false });
    expect(readCharges([{ unitId: 'u-1', amountSen: 100, placement: 'later' }])).toMatchObject({ ok: false, message: expect.stringContaining('O2') });
    expect(readCharges([{ unitId: 'u-1', amountSen: 100, placement: 'o2' }, { unitId: 'u-1', amountSen: 1, placement: 'o2' }])).toMatchObject({ ok: false, message: expect.stringContaining('once') });
    expect(readCharges(Array.from({ length: 21 }, (_, i) => ({ unitId: `u-${i}`, amountSen: 1, placement: 'o2' })))).toMatchObject({ ok: false });
  });

  test("splits a payment between units, and keeps who did it", async () => {
    const sb = withRpc(world());
    const r = await setFinanceCharges(sb, CO, id(1), [
      { unitId: 'u-a4005', amountSen: 20000, placement: 'o2' }, { unitId: 'u-c1513', amountSen: 18985, placement: 'deduction' },
    ], 'u-fin', { id: 7, name: 'Chew' } as never);
    expect(r).toEqual({
      ok: true, lineId: id(1), charges: [
        { unitId: 'u-a4005', unitLabel: 'SKYLINE KL A-40-05', amountSen: 20000, placement: 'o2', landsIn: '2026-11', setBy: null, setAt: '2026-12-04T05:00:00Z' },
        { unitId: 'u-c1513', unitLabel: 'SKYLINE KL C-15-13', amountSen: 18985, placement: 'deduction', landsIn: '2026-11', setBy: null, setAt: '2026-12-04T05:00:00Z' },
      ],
    });
    expect(calls(sb)).toEqual([{ fn: 'set_ledger_owner_charges', args: {
      p_line: id(1), p_by: 'u-fin',
      p_charges: [{ unit_id: 'u-a4005', amount_sen: 20000, placement: 'o2' }, { unit_id: 'u-c1513', amount_sen: 18985, placement: 'deduction' }],
    } }]);
    expect(tablesOf(sb).entity_audit_log).toEqual([expect.objectContaining({
      entity_type: 'LEDGER_OWNER_CHARGE', entity_id: id(1), entity_doc_no: 'HPV-2611-082', action: 'UPDATE', company_id: CO,
      field_changes: [{ field: 'owner_charges', from: 'SKYLINE KL A-40-05 RM 389.85 O2', to: 'SKYLINE KL A-40-05 RM 200.00 O2; SKYLINE KL C-15-13 RM 189.85 deduction' }],
    })]);
    /* The same again changes nothing, and says nothing. */
    await setFinanceCharges(sb, CO, id(1), [
      { unitId: 'u-a4005', amountSen: 20000, placement: 'o2' }, { unitId: 'u-c1513', amountSen: 18985, placement: 'deduction' },
    ], 'u-fin');
    expect(tablesOf(sb).entity_audit_log).toHaveLength(1);
    /* Cleared. */
    expect(await setFinanceCharges(sb, CO, id(1), [], 'u-fin')).toMatchObject({ ok: true, charges: [] });
    expect(tablesOf(sb).entity_audit_log[1]).toMatchObject({ field_changes: [{ field: 'owner_charges', to: null }] });
  });

  test('refuses what the database would, and charges a markup', async () => {
    const sb = withRpc(world());
    const refused = async (line: number, charges: Array<{ unitId: string; amountSen: number; placement: 'o2' | 'deduction' }>) => {
      const r = await setFinanceCharges(sb, CO, id(line), charges, null);
      return r.ok ? 'ok' : `${r.status} ${r.error}`;
    };
    const o2 = (unitId: string, amountSen: number) => [{ unitId, amountSen, placement: 'o2' as const }];
    expect(await refused(9, o2('u-a4005', 100))).toBe('409 not_finance');
    expect(await refused(10, o2('u-a4005', 100))).toBe('409 not_finance');
    expect(await refused(11, o2('u-a4005', 100))).toBe('409 not_finance');
    expect(await refused(8, o2('u-a4005', 100))).toBe('409 not_finance');
    expect(await refused(13, o2('u-a4005', 100))).toBe('404 not_found');
    expect(await refused(99, o2('u-a4005', 100))).toBe('404 not_found');
    expect(await refused(14, o2('u-d1803', 100))).toBe('409 reversed');
    expect(await refused(5, o2('u-a4005', 100))).toBe('409 staff_claim');
    expect(await refused(7, o2('u-a4005', 100))).toBe('409 staff_claim');
    expect(await refused(3, o2('u-b2203', 100))).toBe('409 owner_pays_back');
    expect(await refused(3, o2('u-nowhere', 100))).toBe('422 unknown_unit');
    expect(calls(sb)).toEqual([]);
    /* A reversed journal's charge can still be removed; another unit of the request's bill can be charged; more than
       the line is a markup, charged as typed (0444). */
    expect(await refused(14, [])).toBe('ok');
    expect(await refused(3, o2('u-d1803', 36000))).toBe('ok');
    expect(await refused(2, o2('u-a4005', 3900))).toBe('ok');
    expect(calls(sb).map((x) => x.args.p_line)).toEqual([id(14), id(3), id(2)]);
  });

  test('a document posted again after a reversal: charged on the new posting once the reversed one is cleared', async () => {
    const sb = withRpc(world());
    tablesOf(sb).v_gl_entries = [...tablesOf(sb).v_gl_entries, gl(16, 'JE-2611-0805', '2026-11-16', 'API', 'TC-API-2611-150', 12000)];
    const o2 = [{ unitId: 'u-d1803', amountSen: 12000, placement: 'o2' as const }];
    expect(await setFinanceCharges(sb, CO, id(16), o2, null)).toMatchObject({
      ok: false, status: 409, error: 'charged_before', message: expect.stringContaining('TC-API-2611-150 was posted before and reversed') as unknown,
    });
    expect(calls(sb)).toEqual([]);
    expect(await setFinanceCharges(sb, CO, id(14), [], null)).toMatchObject({ ok: true, charges: [] });
    expect(await setFinanceCharges(sb, CO, id(16), o2, null)).toMatchObject({ ok: true, charges: [{ unitId: 'u-d1803', amountSen: 12000 }] });
    /* Taking a charge off the new posting is never held up. */
    expect(await setFinanceCharges(sb, CO, id(16), [], null)).toMatchObject({ ok: true, charges: [] });
  });

  test("passes the database's refusals on, and waits for 0440", async () => {
    const sb = world();
    /* No function yet (PGRST202). */
    expect(await setFinanceCharges(sb, CO, id(2), [{ unitId: 'u-a4005', amountSen: 100, placement: 'o2' }], null)).toMatchObject({ ok: false, status: 409, error: 'not_ready' });
    /* The function said no (a closed statement, a lock): its words, nothing changed. */
    (sb as unknown as { rpc: unknown }).rpc = async () => ({ data: null, error: { code: 'P0001', message: 'The O2 charge is on a closed owner statement or kept by a lock, so it stays. Change it on the owner\'s statement.' } });
    expect(await setFinanceCharges(sb, CO, id(1), [], null)).toEqual({
      ok: false, status: 409, error: 'refused', message: "The O2 charge is on a closed owner statement or kept by a lock, so it stays. Change it on the owner's statement.",
    });
    expect(tablesOf(sb).entity_audit_log ?? []).toEqual([]);
    (sb as unknown as { rpc: unknown }).rpc = async () => ({ data: null, error: { code: '40P01', message: 'deadlock detected' } });
    await expect(setFinanceCharges(sb, CO, id(1), [], null)).rejects.toThrow('deadlock');
    /* Before 0440 the table is not there either. */
    expect(await setFinanceCharges(world({ before0440: true }), CO, id(2), [], null)).toMatchObject({ ok: false, status: 409, error: 'not_ready' });
  });

  test("the handlers: the list says who may charge; Petty cash's edit to charge", async () => {
    const { Hono } = await import('hono');
    const { maintenanceSpendHandler } = await import('../src/conts/maintenance-spend');
    const { setFinanceChargesHandler } = await import('../src/conts/finance-payments');
    const sb = withRpc(world());
    const t = tablesOf(sb);
    t.acc_sub_departments = [];
    t.conts_departments = [];
    /* Who charged: the signed-in person's staff record (conts_staff, by email). */
    t.conts_staff = [{ id: 'u-fin', full_name: 'Finance Fiona', email: 'fiona@example.test', active: true, role: 'finance_admin' }];
    const app = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => {
        c.set('supabase' as never, sb as never); c.set('companyId' as never, CO as never);
        c.set('houzsUser' as never, { name: 'Chew', permissions_set: new Set(perms) } as never);
        c.set('user' as never, { email: 'fiona@example.test' } as never);
        await next();
      });
      a.get('/r', maintenanceSpendHandler as never);
      a.put('/r/finance-lines/:lineId/charges', setFinanceChargesHandler as never);
      return a;
    };
    const put = (a: ReturnType<typeof app>, lineId: string, body: unknown) =>
      a.request(`/r/finance-lines/${lineId}/charges`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const viewer = app(['scm.ledger.use']);
    const editor = app(['scm.ledger.use', 'scm.payment_voucher.write']);
    const seen = (await (await viewer.request('/r?month=2026-11')).json()) as { mayChargeOwner: boolean; finance: { rows: unknown[]; ready: boolean } };
    expect(seen.mayChargeOwner).toBe(false);
    expect(seen.finance).toMatchObject({ ready: true, rows: expect.any(Array) });
    expect(seen.finance.rows).toHaveLength(5);
    expect(((await (await editor.request('/r?month=2026-11')).json()) as { mayChargeOwner: boolean }).mayChargeOwner).toBe(true);
    const one = { charges: [{ unitId: 'u-a4005', amountSen: 3899, placement: 'o2' }] };
    expect((await put(viewer, id(2), one)).status).toBe(403);
    expect((await put(editor, 'not-a-line', one)).status).toBe(422);
    expect((await put(editor, id(2), { charges: [{ unitId: 'u-a4005', amountSen: -1, placement: 'o2' }] })).status).toBe(422);
    /* RM 58.49 on a RM 38.99 payment: a markup, charged as it is. */
    const markup = await put(editor, id(2), { charges: [{ unitId: 'u-a4005', amountSen: 5849, placement: 'deduction' }] });
    expect(markup.status).toBe(200);
    expect(await markup.json()).toMatchObject({ ok: true, charges: [{ unitId: 'u-a4005', amountSen: 5849, placement: 'deduction' }] });
    expect(calls(sb).at(-1)!.args.p_charges).toEqual([{ unit_id: 'u-a4005', amount_sen: 5849, placement: 'deduction' }]);
    const ok = await put(editor, id(2), one);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, charges: [{ unitId: 'u-a4005', amountSen: 3899, placement: 'o2' }] });
    expect(calls(sb).at(-1)!.args.p_by).toBe('u-fin');
  });
});
