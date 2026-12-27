/* A renovation contract AutoCount booked before go-live and entered again after it (chew, 3 Dec 2026). Pinned:
     • the dry run lists the contract's live journals (RCON, RVO) with what each put on the advance, and the customer
       merge, and changes nothing;
     • Apply reverses each journal on its own day, gives the contract AutoCount's advance account, its go-live amount and
       what AutoCount invoiced, and merges AutoCount's code into the order's: the order keeps its customer;
     • afterwards the ledger reads the contract as seeded at go-live: it never signs it again, and a VO posts only its
       difference (RVO) on AutoCount's advance account;
     • it is refused when the ERP already moved revenue on the contract, the advance account is not AutoCount's own
       project account, the AutoCount code is not a renovation customer, the amount is more than the contract, or the
       contract was never signed in the ledger;
     • running it again changes nothing more;
     • finance's alone. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { contractPostingState, postContractChange } from '../src/acc/reno-ledger';
import { applyAutocountContract, previewAutocountContract } from '../src/acc/reno-autocount-contract';

const CO = 1;
const SO = 'TC-SO-2611-046';
const acct = (code: string, name: string, type: string, over: Row = {}): Row => ({
  company_id: CO, account_code: code, account_name: name, account_type: type, parent_code: null, is_active: true, special_type: null, acc_money: false, ...over,
});
const item = (id: string, total: number, over: Row = {}): Row => ({
  id, doc_no: SO, company_id: CO, item_group: 'RENOVATION', item_code: 'RN-WORKS', total_sen: total, cancelled: false, ...over,
});
const INPUT = { soDocNo: SO, autocountDebtorCode: '301-M138', advanceAccountCode: '481-A023', billedBeforeGoLiveSen: 1_899_900 };

function world(over: { allocations?: Row[]; acControl?: string } = {}) {
  return fakeSb({
    accounts: [
      acct('302-0000', 'INHOUSE RENOVATION CUSTOMER', 'ASSET', { special_type: 'SDC' }),
      acct('481-0000', 'ACCRUAL OF SALES (THE CONTS)', 'LIABILITY'),
      acct('481-0007', "ACCRUAL SALES - JUL'26", 'LIABILITY', { parent_code: '481-0000' }),
      acct('481-A023', 'ASTRUM R-54-16', 'LIABILITY', { parent_code: '481-0007' }),
      acct('481-A030', 'ASTRUM R-54-16', 'LIABILITY', { parent_code: '481-0000' }),
      acct('310-0010', 'HONG LEONG BANK', 'ASSET'),
    ],
    companies: [{ id: CO, code: 'TC', name: 'The Conts' }],
    acc_account_roles: [],
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', documents_cutover_date: '2026-11-16', fiscal_year_end_month: 8 }],
    debtors: [
      { id: 'd-new', company_id: CO, code: '302-T002', name: 'THORN SLATE FOXTROT (ASTRUM R-54-16)', control_account: '302-0000', is_active: true },
      { id: 'd-ac', company_id: CO, code: '301-M138', name: 'MS. / MR. THORN SLATE FOXTROT (ASTRUM R-53A-16)', control_account: over.acControl ?? '302-0000', is_active: true },
    ],
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, so_kind: 'RENOVATION', status: 'RENO_CONFIRMED', so_date: '2026-11-27', debtor_code: '302-T002', debtor_name: 'THORN SLATE FOXTROT' }],
    mfg_sales_order_items: [item('i1', 2_049_900)],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, advance_account_code: '481-A030', billed_before_golive_sen: 0, golive_contract_sen: null }],
    reno_revenue_allocations: over.allocations ?? [],
    /* AutoCount's code on the ledger: its receipt of 23 Oct. */
    v_gl_entries: [{ line_id: 1, company_id: CO, party_code: '301-M138', account_code: '302-0000', debit_sen: 0, credit_sen: 949_950 }],
    sales_invoices: [{ id: 1, company_id: CO, invoice_number: 'I-2607-104', debtor_code: '301-M138', debtor_name: 'MS. / MR. THORN SLATE FOXTROT (ASTRUM R-53A-16)' }],
    customer_credits: [],
    journal_entries: [], journal_entry_lines: [],
  }, {}, [], ['journal_entry_lines']);
}

/** The order as the ERP signed it: RCON on 27 Nov at RM 20,499, then a VO of 3 Dec down to RM 18,999. */
async function signedTwice() {
  const sb = world();
  expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-11-27', actor: 'x' })).toMatchObject({ ok: true, status: 'posted' });
  sb.tables.mfg_sales_order_items[0]!.total_sen = 1_899_900;
  expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-12-03', actor: 'x' })).toMatchObject({ ok: true, status: 'posted' });
  return sb;
}

const advanceOf = (sb: ReturnType<typeof world>, account: string) => sb.tables.journal_entry_lines
  .filter((l) => l.account_code === account).reduce((s, l) => s + Number(l.credit_sen ?? 0) - Number(l.debit_sen ?? 0), 0);

describe('a contract AutoCount booked, entered again after go-live', () => {
  test('the dry run lists the journals to reverse and the customer merge, and changes nothing', async () => {
    const sb = await signedTwice();
    const r = await previewAutocountContract(sb, CO, INPUT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preview.problems).toEqual([]);
    expect(r.preview.contractSen).toBe(1_899_900);
    expect(r.preview.reverse.map((j) => [j.sourceType, j.sourceDocNo, j.entryDate, j.advanceSen])).toEqual([
      ['RCON', SO, '2026-11-27', 2_049_900], ['RVO', `${SO}-1`, '2026-12-03', -150_000],
    ]);
    expect(r.preview.merge).toMatchObject({ from: '301-M138', to: '302-T002', moves: [{ accountCode: '302-0000', balanceSen: -949_950 }], invoices: ['I-2607-104'] });
    expect(sb.tables.journal_entries.filter((j) => j.reversed)).toHaveLength(0);
    expect(sb.tables.reno_so_contracts[0]).toMatchObject({ advance_account_code: '481-A030', golive_contract_sen: null });
  });

  test("Apply reverses each journal on its own day, seeds AutoCount's figures and merges AutoCount's code into the order's", async () => {
    const sb = await signedTwice();
    const r = await applyAutocountContract(sb, CO, INPUT);
    expect(r.ok).toBe(true);
    const contras = sb.tables.journal_entries.filter((j) => String(j.source_type).endsWith('_REVERSAL'));
    expect(contras.map((j) => [j.source_type, j.entry_date])).toEqual([['RCON_REVERSAL', '2026-11-27'], ['RVO_REVERSAL', '2026-12-03']]);
    expect(sb.tables.journal_entries.filter((j) => ['RCON', 'RVO'].includes(String(j.source_type))).every((j) => j.reversed)).toBe(true);
    expect(advanceOf(sb, '481-A030')).toBe(0);
    expect(sb.tables.reno_so_contracts[0]).toMatchObject({ advance_account_code: '481-A023', golive_contract_sen: 1_899_900, billed_before_golive_sen: 1_899_900 });
    /* The order keeps its customer; AutoCount's code goes into it and is switched off. */
    expect(sb.tables.mfg_sales_orders[0]).toMatchObject({ debtor_code: '302-T002', debtor_name: 'THORN SLATE FOXTROT', so_date: '2026-11-27' });
    expect(sb.tables.sales_invoices[0]).toMatchObject({ debtor_code: '302-T002' });
    expect(sb.tables.debtors.find((d) => d.code === '301-M138')).toMatchObject({ is_active: false });
    expect(sb.tables.journal_entries.find((j) => j.source_type === 'DMERGE')).toMatchObject({ source_doc_no: '301-M138>302-T002' });
  });

  test('afterwards the ledger never signs it again, and a VO posts only its difference on AutoCount\'s advance', async () => {
    const sb = await signedTwice();
    await applyAutocountContract(sb, CO, INPUT);
    expect(await contractPostingState(sb, { companyId: CO, soDocNo: SO })).toMatchObject({ ok: true, status: 'in_step' });
    expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-12-04', actor: 'x' })).toMatchObject({ ok: true, status: 'nothing' });
    sb.tables.mfg_sales_order_items.push(item('i2', 100_000));
    expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-12-05', actor: 'x' })).toMatchObject({ ok: true, status: 'posted' });
    const last = sb.tables.journal_entries[sb.tables.journal_entries.length - 1]!;
    expect(last.source_type).toBe('RVO');
    expect(sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === last.id).map((l) => [l.account_code, l.debit_sen, l.credit_sen, l.party_code ?? null]))
      .toEqual([['302-0000', 100_000, 0, '302-T002'], ['481-A023', 0, 100_000, null]]);
  });

  test('running it again changes nothing more', async () => {
    const sb = await signedTwice();
    await applyAutocountContract(sb, CO, INPUT);
    const entries = sb.tables.journal_entries.length;
    const again = await previewAutocountContract(sb, CO, INPUT);
    expect(again.ok && again.preview.problems).toEqual([]);
    expect(again.ok && again.preview.reverse).toEqual([]);
    expect((await applyAutocountContract(sb, CO, INPUT)).ok).toBe(true);
    expect(sb.tables.journal_entries.length).toBe(entries);
  });

  test('refused, with nothing changed, when it is not this case', async () => {
    const problemsOf = async (sb: ReturnType<typeof world>, input = INPUT) => {
      const r = await previewAutocountContract(sb, CO, input);
      return r.ok ? r.preview.problems.join(' | ') : r.error;
    };
    const invoiced = world({ allocations: [{ so_doc_no: SO, company_id: CO, source_type: 'SI', source_doc_no: 'TC-SI-2612-001' }] });
    await postContractChange(invoiced, { companyId: CO, soDocNo: SO, date: '2026-11-27', actor: 'x' });
    expect(await problemsOf(invoiced)).toMatch(/already moved revenue on TC-SO-2611-046 \(TC-SI-2612-001\)/);

    const sb = await signedTwice();
    expect(await problemsOf(sb, { ...INPUT, advanceAccountCode: '481-A030' })).toMatch(/the account the ERP signed it on/);
    expect(await problemsOf(sb, { ...INPUT, advanceAccountCode: '310-0010' })).toMatch(/not a sub-account of 480-0000 or 481-0000/);
    expect(await problemsOf(sb, { ...INPUT, billedBeforeGoLiveSen: 2_000_000 })).toMatch(/more than the contract/);
    expect(await problemsOf(world({ acControl: '300-0000' }))).toMatch(/301-M138 is under 300-0000/);
    expect(await problemsOf(world())).toMatch(/never signed in the ledger/);
    const r = await applyAutocountContract(sb, CO, { ...INPUT, advanceAccountCode: '481-A030' });
    expect(r).toMatchObject({ ok: false, status: 'problems' });
    expect(sb.tables.journal_entries.filter((j) => j.reversed)).toHaveLength(0);
  });
});

describe('who does it', () => {
  test("finance's alone; a dry run answers with the preview", async () => {
    const { Hono } = await import('hono');
    const { renoAutocountContract } = await import('../src/scm/routes/accounting-reno-opening');
    const sb = await signedTwice();
    const appWith = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => { c.set('supabase' as never, sb as never); c.set('companyId' as never, CO as never); c.set('houzsUser' as never, { name: 'x', permissions_set: new Set(perms) } as never); await next(); });
      a.post('/r', renoAutocountContract as never);
      return a;
    };
    const ask = (perms: string[]) => appWith(perms).request('/r', { method: 'POST', body: JSON.stringify({ ...INPUT, dryRun: true }), headers: { 'content-type': 'application/json' } });
    expect((await ask([])).status).toBe(403);
    const ok = await ask(['scm.payment_voucher.post']);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { preview: { reverse: unknown[] } }).preview.reverse).toHaveLength(2);
  });
});
