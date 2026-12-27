// An ordinary sales order turned into a renovation contract (engine/backend/src/scm/lib/renovation-from-order.ts), end to
// end on an in-memory Postgres (PGlite) built from migrations-pg: the SQL runs over postgres.js with the production
// options, then the ledger part (payments re-booked, the contract posted) runs on the rows that SQL left behind.
// Four orders finance turns: one never in AutoCount and copied from another customer's order, one AutoCount had booked
// before go-live, one older than go-live that AutoCount never had, and one AutoCount had booked whole and taken no income
// of (which finance's go-live upload, acc/reno-opening, is then tried on). Then the orders New Sales Order signs by itself
// (routes/renovation-new-order.ts): saved live, confirmed from a draft, and the ones it leaves to finance.
// Every name and figure is made up.
// No staging, no production, no secrets: the database lives and dies in this process.
//
// Run: node scripts/api-checks/renovation-turn-order.mjs
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.RENO_CHECK_PORT ?? 55438);

const out = await build({
  stdin: {
    contents: ['db', 'so', 'from-order', 'billing', 'po-split'].map((f) => `export * from './engine/backend/src/scm/lib/renovation-${f}.ts';`).join('\n')
      + `\nexport { fakeSb } from './engine/backend/src/scm/lib/fake-postgrest.ts';
      export { bookPaymentsOnCustomer } from './engine/backend/src/acc/reno-order-payments.ts';
      export { postContractChange, contractPostingState } from './engine/backend/src/acc/reno-ledger.ts';
      export { applyRenoOpening } from './engine/backend/src/acc/reno-opening.ts';
      export { startNewOrder, confirmProblems, signConfirmed } from './engine/backend/src/scm/routes/renovation-new-order.ts';
      export { d1Compat } from './engine/backend/src/db/d1-compat.ts';
      export { Hono } from './engine/backend/node_modules/hono';`,
    resolveDir: root, loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error',
});
const tmp = mkdtempSync(join(tmpdir(), 'reno-turn-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);

let fails = 0;
let passes = 0;
const check = (name, ok, detail = '') => {
  if (ok) passes++; else fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ` :: ${detail}` : ''}`);
};
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const refusal = async (name, code, fn) => {
  try { await fn(); check(name, false, 'expected a refusal, got success'); }
  catch (e) { check(name, e instanceof M.RenoError && e.code === code, e instanceof M.RenoError ? `${e.status} ${e.code} ${e.message}` : String(e.message ?? e).slice(0, 300)); }
};
const RM = (n) => Math.round(n * 100);

/* ---------- database ---------- */
const { PGlite } = await import('@electric-sql/pglite');
const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
const pg = new PGlite({ extensions: { pg_trgm, btree_gist } });
for (const r of ['pos_app', 'service_role', 'anon', 'authenticated']) {
  await pg.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r}; end if; end $$;`);
}
await pg.exec('create schema if not exists extensions');
const migrations = readdirSync(join(root, 'migrations-pg')).filter((f) => f.endsWith('.sql')).sort();
const failed = [];
for (const f of migrations) {
  try { await pg.exec(`begin;\n${readFileSync(join(root, 'migrations-pg', f), 'utf8')}\ncommit;`); }
  catch (e) { await pg.exec('rollback;').catch(() => {}); failed.push(`${f}: ${String(e.message).slice(0, 120)}`); }
}
check(`all ${migrations.length} migrations apply on PGlite`, failed.length === 0, failed.join(' | '));

const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
const { default: postgres } = await import('postgres');
/* The routes open connections of their own beside this script's. */
const server = new PGLiteSocketServer({ db: pg, port: PORT, maxConnections: 40 });
await server.start();
// engine/backend/src/db/pg.ts options: no prepared statements, no type fetch, bigint as number.
const sql = postgres(`postgres://postgres@127.0.0.1:${PORT}/postgres`, {
  max: 1, prepare: false, fetch_types: false,
  types: { bigint: { to: 20, from: [20], parse: (x) => Number(x), serialize: (x) => String(x) } },
});
const db = M.renoDbOf(sql);
const tx = (fn) => M.inRenoTx(sql, (d) => fn(d));
const one = async (text, params) => (await db.q(text, params))[0];

/* ---------- seed ---------- */
const CO = 1;
const STAFF = '00000000-0000-4000-8000-000000000001';
const actor = { name: 'Check Runner', staffId: STAFF, userId: null, companyId: CO, docPrefix: 'TC-' };
await db.q(`insert into scm.acc_company_settings (company_id, ledger_start_date, documents_cutover_date) values ($1, '2026-09-01', '2026-11-16')
  on conflict (company_id) do update set ledger_start_date = excluded.ledger_start_date, documents_cutover_date = excluded.documents_cutover_date`, [CO]);
for (const [code, name, type, parent, special] of [
  ['301-0000', 'DREAM CRAFTER CUSTOMERS', 'ASSET', null, 'SDC'], ['302-0000', 'THE CONTS CUSTOMERS', 'ASSET', null, 'SDC'], ['310-0010', 'A BANK', 'ASSET', null, null],
  ['480-0000', 'ADVANCES (DREAM CRAFTER)', 'LIABILITY', null, null], ['481-0000', 'ADVANCES (THE CONTS)', 'LIABILITY', null, null],
  ['481-0007', 'ADVANCES JULY', 'LIABILITY', '481-0000', null], ['481-V900', 'VISTA B-2-2', 'LIABILITY', '481-0007', null], ['481-V901', 'VISTA B-2-20', 'LIABILITY', '481-0007', null],
  ['481-O900', 'ORCHARD B-2-2', 'LIABILITY', '481-0007', null],
]) {
  await db.q(`insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, special_type) values ($1, $2, $3, $4, $5, $6)`, [CO, code, name, type, parent, special]);
}
const debtor = (code, name, control) => db.q(`insert into scm.debtors (company_id, code, name, control_account) values ($1, $2, $3, $4)`, [CO, code, name, control]);
await debtor('302-L900', 'MR LIM (VISTA C-3-3)', '302-0000');
await debtor('302-M900', 'MS. / MR. LIMA (VISTA B-2-2)', '302-0000');
await debtor('302-M901', 'MS. / MR. ONG (VISTA B-2-20)', '302-0000');

const { id: supplierId } = await one(`insert into scm.suppliers (code, name) values ('TS-CARP', 'TEST Carpentry') returning id`);
for (const [code, name, cat] of [['RN-WARDROBE', 'Wardrobe', 'ACCESSORY'], ['RN-LIGHT', 'Light fitting', 'ACCESSORY'], ['RN-CURTAIN', 'Curtain', 'CARPET'], ['RN-SERVICE', 'Project management', 'SERVICE']]) {
  await db.q(`insert into scm.mfg_products (id, code, name, category, company_id) values ($1, $2, $3, $4::scm.mfg_product_category, $5) on conflict (id) do nothing`, [`mfg-${code.toLowerCase()}`, code, name, cat, CO]);
}
await db.q(`insert into scm.supplier_material_bindings (company_id, supplier_id, material_kind, item_code, material_name, supplier_sku, is_main_supplier)
  values ($1, $2, 'mfg_product', 'RN-WARDROBE', 'Wardrobe', 'W-1', true)`, [CO, supplierId]);

const project = async (name, building, unit, brand, financeKind) =>
  (await one(`insert into public.projects (name, stage, building, unit_no, brand, finance_kind, company_id) values ($1, 'design', $2, $3, $4, $5, $6) returning id`, [name, building, unit, brand, financeKind, CO])).id;
const projectA = await project('VISTA A-10-5', 'VISTA', 'A-10-5', 'The Conts', 'INHOUSE_RENOVATION');
const projectB = await project('VISTA B-2-2', 'VISTA', 'B-2-2', 'The Conts', 'INHOUSE_RENOVATION');
const projectC = await project('VISTA D-4-4', 'VISTA', 'D-4-4', 'Dream Crafter', null);

/** An ordinary confirmed order, its money under the goods groups as the order page keeps it. */
async function order(docNo, soDate, projectId, { customer, unit, code = null, rooms = [], lines, terms = [1000, 5000, 3500, 500] }) {
  const total = lines.reduce((s, l) => s + l.qty * l.price - (l.discount ?? 0), 0);
  const cost = lines.reduce((s, l) => s + l.qty * (l.cost ?? 0), 0);
  await db.q(`insert into scm.mfg_sales_orders (doc_no, so_date, company_id, so_kind, status, debtor_name, debtor_code, project_id, building, unit_no, agent, room_sections,
      mattress_sofa_sen, mattress_sofa_cost_sen, local_total_sen, balance_sen, total_cost_sen, total_revenue_sen, subtotal_sen)
    values ($1, $2::date, $3, 'STANDARD', 'CONFIRMED', $4, $5, $6, 'VISTA', $7, 'SALES ONE', $8::text::jsonb, $9, $10, $9, $9, $10, $9, $9)`,
  [docNo, soDate, CO, customer, code, projectId, unit, JSON.stringify(rooms), total, cost]);
  const ids = [];
  for (const [i, l] of lines.entries()) {
    const { id } = await one(`insert into scm.mfg_sales_order_items (doc_no, company_id, line_no, line_date, item_group, item_code, description, remark, uom, room, qty, unit_price_sen, discount_sen, total_sen, total_inc_sen, balance_sen,
        unit_cost_sen, line_cost_sen, debtor_code, debtor_name)
      values ($1, $2, $3, $4::date, 'mattress_sofa', $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, $13, $14, $15, $16, $17) returning id`,
    [docNo, CO, i + 1, soDate, l.item, l.name, l.remark ?? null, l.uom ?? 'UNIT', l.room ?? null, l.qty, l.price, l.discount ?? 0, l.qty * l.price - (l.discount ?? 0), l.cost ?? 0, l.qty * (l.cost ?? 0), code, customer]);
    ids.push(id);
  }
  for (const [i, bp] of terms.entries()) {
    await db.q(`insert into scm.reno_doc_instalments (so_doc_no, seq, label, pct_bp, company_id) values ($1, $2, $3, $4, $5)`, [docNo, i + 1, `Stage ${i + 1}`, bp, CO]);
  }
  return ids;
}
const payment = async (docNo, paidAt, sen, status) => {
  const { id } = await one(`insert into scm.mfg_sales_order_payments (so_doc_no, paid_at, method, amount_sen, company_id) values ($1, $2::date, 'transfer', $3, $4) returning id::text as id`, [docNo, paidAt, sen, CO]);
  await db.q(`insert into scm.acc_official_receipts (company_id, or_number, status, payment_source, payment_id, doc_no, amount_sen, channel_account_code) values ($1, $2, $3, 'SOPAY', $4, $5, $6, $7)`,
    [CO, `OR-${id.slice(0, 8)}`, status, id, docNo, sen, status === 'FORMAL' ? '310-0010' : null]);
  return id;
};
const journal = async (jeNo, date, type, doc, lines) => {
  const total = lines.reduce((s, l) => s + l.d, 0);
  const { id } = await one(`insert into scm.journal_entries (je_no, entry_date, source_type, source_doc_no, total_debit_sen, total_credit_sen, posted, company_id) values ($1, $2::date, $3, $4, $5, $5, true, $6) returning id`, [jeNo, date, type, doc, total, CO]);
  for (const [i, l] of lines.entries()) {
    await db.q(`insert into scm.journal_entry_lines (journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code, company_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`, [id, i + 1, l.a, l.d, l.c, l.p ? 'CUSTOMER' : null, l.p ?? null, CO]);
  }
};

/* A: never in AutoCount; copied from MR LIM's order, so it carries his account and its payment is booked there, matched on the bank statement. */
const A = 'TC-SO-2611-901';
const itemsA = await order(A, '2026-11-27', projectA, {
  customer: 'MS TANGO', unit: 'A-10-5', code: '302-L900', rooms: ['KITCHEN', 'Balcony', 'Living hall'],
  lines: [
    { item: 'RN-LIGHT', name: 'Light fitting', room: 'Living hall', qty: 4, price: RM(250), cost: RM(100) },
    { item: 'RN-WARDROBE', name: 'Wardrobe', remark: 'Swing door, oak', room: 'Kitchen', qty: 1, price: RM(15000), cost: RM(3000), uom: 'SET' },
    { item: 'RN-SERVICE', name: 'Project management', qty: 1, price: RM(3000), discount: RM(2000) },
    { item: 'RN-CURTAIN', name: 'Curtain', room: 'living hall', qty: 2, price: 0 },
  ],
});
const paidA = await payment(A, '2026-11-19', RM(3000), 'FORMAL');
await payment(A, '2026-12-04', RM(500), 'DRAFT');
await journal('JE-2611-9001', '2026-11-19', 'SOPAY', paidA, [{ a: '310-0010', d: RM(3000), c: 0 }, { a: '302-0000', d: 0, c: RM(3000), p: '302-L900' }]);
const { id: statementId } = await one(`insert into scm.acc_bank_statements (company_id, account_code, file_name, file_hash) values ($1, '310-0010', 'test.csv', 'x') returning id`, [CO]);
const { id: bankLine } = await one(`insert into scm.acc_bank_statement_lines (statement_id, company_id, line_no, booked_on, amount_sen, state, posted_je_no) values ($1, $2, 1, '2026-11-19', $3, 'POSTED', 'JE-2611-9001') returning id`, [statementId, CO, RM(3000)]);
await db.q(`insert into scm.acc_bank_statement_matches (bank_line_id, company_id, je_no, amount_sen, match_reason) values ($1, $2, 'JE-2611-9001', $3, 'manual')`, [bankLine, CO, RM(3000)]);
const { id: poId } = await one(`insert into scm.purchase_orders (po_number, supplier_id, created_by, company_id, status) values ('TC-PO-2611-900', $1, $2, $3, 'SUBMITTED') returning id`, [supplierId, STAFF, CO]);
await db.q(`insert into scm.purchase_order_items (purchase_order_id, material_kind, item_code, material_name, qty, unit_price_sen, line_total_sen, so_item_id, company_id) values ($1, 'mfg_product', 'RN-WARDROBE', 'Wardrobe', 1, $2, $2, $3, $4)`, [poId, RM(3000), itemsA[1], CO]);

/* B: AutoCount booked 20,000 of it (2,000 collected and invoiced, 18,000 still owed); the order is 21,000. */
const B = 'TC-SO-2611-902';
await order(B, '2026-11-30', projectB, { customer: 'MR LIMA', unit: 'B-2-2', rooms: ['Hall'], lines: [{ item: 'RN-WARDROBE', name: 'Wardrobe', room: 'Hall', qty: 1, price: RM(21000), cost: RM(1500) }] });
await db.q(`insert into scm.so_autocount_received (so_doc_no, company_id, received_sen) values ($1, $2, $3)`, [B, CO, RM(2000)]);
await db.q(`insert into scm.sales_invoices (invoice_number, debtor_name, debtor_code, total_sen, status, opening_balance, company_id, created_by) values ('I-2607-900', 'MR LIMA', '302-M900', $1, 'SENT', true, $2, $3)`, [RM(18000), CO, STAFF]);
await journal('JE-2608-9002', '2026-08-31', 'OPENING', 'OPENING', [{ a: '302-0000', d: RM(10000), c: 0 }, { a: '481-V900', d: 0, c: RM(10000) }]);
await journal('JE-2610-9003', '2026-10-31', 'ACJ', 'ACJ-2610', [{ a: '302-0000', d: RM(8000), c: 0 }, { a: '481-V900', d: 0, c: RM(8000) }]);

/* C: Dream Crafter, signed before go-live, never in AutoCount; no customer account, so its confirmed payment was never booked. */
const C = 'TC-SO-2611-903';
await order(C, '2026-11-09', projectC, { customer: 'MS HO', unit: 'D-4-4', lines: [{ item: 'RN-WARDROBE', name: 'Wardrobe', qty: 2, price: RM(6000) }] });
await payment(C, '2026-11-19', RM(1200), 'FORMAL');

/* D: no payment terms yet. */
const D = 'TC-SO-2611-904';
await order(D, '2026-11-30', projectC, { customer: 'MS HO', unit: 'D-4-4', lines: [{ item: 'RN-SERVICE', name: 'Project management', qty: 1, price: RM(100) }], terms: [] });

/* ---------- reading and the preview ---------- */
const plain = (docNo) => ({ soDocNo: docNo, customerCode: null, advanceAccountCode: null, receivedSen: null });
const preview = async (input) => {
  const f = await M.readTurnFacts(db, CO, input);
  return M.turnPreview(f, input, await M.suggestAccounts(db, CO, f));
};
const pa = await preview(plain(A));
same('A: no problem; whole contract signs', [pa.problems, pa.contractSen, pa.posts], [[], RM(17000), { how: 'signed', amountSen: RM(17000), date: '2026-11-27' }]);
same('A: areas in the order’s own order', pa.areas, [{ heading: 'KITCHEN', lines: 1 }, { heading: 'Living hall', lines: 2 }, { heading: 'Other items', lines: 1 }]);
same('A: the account on it is the other customer’s', pa.account, { code: '302-L900', name: 'MR LIM (VISTA C-3-3)' });
same('A: its payments: one moves with its bank match, one waits', pa.payments.map((p) => [p.step, p.partyCode, p.bankMatched, p.monthClosed]), [['move', '302-L900', true, false], ['waiting', null, false, false]]);
same('A: nothing suggested', pa.suggestions, { customers: [], advances: [] });
const bare = await preview(plain(B));
same('B: the accounts naming the unit are suggested, not B-2-20’s nor another building’s B-2-2', bare.suggestions, { customers: [{ code: '302-M900', name: 'MS. / MR. LIMA (VISTA B-2-2)' }], advances: [{ code: '481-V900', name: 'VISTA B-2-2' }] });
same('B: where its two accounts sit', [bare.control, bare.advanceParent], ['302-0000', '481-0000']);
check('B: without its customer it is stopped', bare.problems.some((p) => p.includes('choose the customer account')), bare.problems.join(' '));
const inputB = { ...plain(B), customerCode: '302-M900', advanceAccountCode: '481-V900' };
const pb = await preview(inputB);
same('B: AutoCount’s figures read from the books', [pb.problems, pb.autocount], [[], { receivedSen: RM(2000), owedSen: RM(18000), bookedSen: RM(20000), advanceSen: RM(18000), incomeSen: RM(2000) }]);
same('B: only the difference posts', pb.posts, { how: 'difference', amountSen: RM(1000), date: '2026-11-30' });
const pc = await preview(plain(C));
same('C: whole, on the go-live day; its confirmed payment is booked', [pc.problems, pc.kind, pc.posts, pc.payments.map((p) => p.step)], [[], 'RENOVATION', { how: 'difference', amountSen: RM(12000), date: '2026-11-17' }, ['book']]);
same('D: no payment terms', (await preview(plain(D))).problems, ['Set the payment terms on the order first.']);

/* ---------- refusals leave the order as it was ---------- */
const headOf = (docNo) => one(`select so_kind, status::text as status, debtor_code, branding, version, local_total_sen, total_cost_sen, mattress_sofa_sen, mattress_sofa_cost_sen, others_sen, others_cost_sen, balance_sen from scm.mfg_sales_orders where doc_no = $1`, [docNo]);
const before = JSON.stringify(await headOf(A));
await refusal('a stale version is refused', 'stale_version', () => tx((d) => M.turnOrderIntoContract(d, actor, plain(A), pa.version + 1)));
await refusal('an order with a problem is refused', 'order_not_ready', async () => { const d = await preview(plain(D)); await tx((t) => M.turnOrderIntoContract(t, actor, plain(D), d.version)); });
await refusal('an order that does not exist', 'so_not_found', () => tx((d) => M.turnOrderIntoContract(d, actor, plain('TC-SO-0000-000'), 1)));
check('and nothing changed', JSON.stringify(await headOf(A)) === before && Number((await one('select count(*)::int as n from scm.reno_so_contracts')).n) === 0);
try {
  await tx(async (d) => { await M.turnOrderIntoContract(d, actor, plain(A), pa.version); throw new Error('stopped'); });
} catch { /* rolled back */ }
check('a failure inside the transaction leaves nothing behind', JSON.stringify(await headOf(A)) === before
  && Number((await one(`select count(*)::int as n from scm.debtors where company_id = 1`)).n) === 3 && Number((await one(`select count(*)::int as n from scm.reno_doc_lines where so_item_id = any(string_to_array($1, ',')::uuid[])`, [itemsA.join(',')])).n) === 0);

/* ---------- turning them ---------- */
const ta = await tx((d) => M.turnOrderIntoContract(d, actor, plain(A), pa.version));
const ha = await headOf(A);
same('A: a renovation contract, its money in one figure, same totals, next version', [ha.so_kind, ha.status, ha.branding, ha.local_total_sen, ha.others_sen, ha.mattress_sofa_sen, ha.total_cost_sen, ha.others_cost_sen, ha.mattress_sofa_cost_sen, ha.version],
  ['RENOVATION', 'RENO_CONFIRMED', 'The Conts', RM(17000), RM(17000), 0, RM(3400), RM(3400), 0, pa.version + 1]);
const ownCustomer = await one(`select code, name, control_account from scm.debtors where company_id = 1 and code = $1`, [ta.customerCode]);
check('A: its own customer account, named by its unit', ha.debtor_code === ta.customerCode && ta.customerCode !== '302-L900' && ownCustomer.control_account === '302-0000' && ownCustomer.name === 'MS TANGO (VISTA A-10-5)', JSON.stringify(ownCustomer));
const ownAdvance = await one(`select account_name, parent_code from scm.accounts where company_id = 1 and account_code = $1`, [ta.advanceAccountCode]);
check('A: its own advance account under 481-0000', ta.advanceAccountCode.startsWith('481-') && ownAdvance.account_name === 'VISTA A-10-5', JSON.stringify(ownAdvance));
const rows = await db.q(`select id::text as id, line_no, item_group, debtor_code, qty, unit_price_sen, discount_sen, total_sen, remark from scm.mfg_sales_order_items where doc_no = $1 order by line_no`, [A]);
same('A: the same four lines, prices and remarks', rows.map((r) => [r.id, r.qty, r.unit_price_sen, r.discount_sen, r.total_sen, r.remark]),
  [[itemsA[0], 4, RM(250), 0, RM(1000), null], [itemsA[1], 1, RM(15000), 0, RM(15000), 'Swing door, oak'], [itemsA[2], 1, RM(3000), RM(2000), RM(1000), null], [itemsA[3], 2, 0, 0, 0, null]]);
check('A: every line a renovation line of that customer', rows.every((r) => r.item_group === 'RENOVATION' && r.debtor_code === ta.customerCode));
const ca = await M.readContract(db, A, CO);
same('A: the contract reads by area', ca.sections.map((s) => [s.heading, s.lines.map((l) => [l.soItemId, l.description, l.qty, l.netSen ?? null])]).map(([h, l]) => [h, l.map((x) => x.slice(0, 3))]),
  [['KITCHEN', [[itemsA[1], 'Swing door, oak', 1]]], ['Living hall', [[itemsA[0], 'Light fitting', 4], [itemsA[3], 'Curtain', 2]]], ['Other items', [[itemsA[2], 'Project management', 1]]]]);
same('A: contract sum = the order’s total', [ca.totals.originalContractSen, ca.totals.revisedContractSen], [RM(17000), RM(17000)]);
check('A: its supplier and cost came along', ca.sections[0].lines[0].supplierId === supplierId && ca.sections[0].lines[0].unitCostSen === RM(3000));
same('A: the payment terms stay', (await db.q(`select seq, pct_bp from scm.reno_doc_instalments where so_doc_no = $1 order by seq`, [A])).map((r) => r.pct_bp), [1000, 5000, 3500, 500]);
const ba = await M.billingView(db, A, CO);
same('A: instalments bill from the first', [ba.nextSeq, ba.instalments.map((i) => i.amountSen)], [1, [RM(1700), RM(8500), RM(5950), RM(850)]]);
const split = await M.previewPoSplit(db, A, CO);
check('A: the line already on a purchase order is not offered again', !split.groups.flatMap((g) => g.lines).some((l) => l.soItemId === itemsA[1]) && !split.blocked.some((l) => l.soItemId === itemsA[1]), JSON.stringify(split).slice(0, 300));
check('A: the order’s History says so', Number((await one(`select count(*)::int as n from scm.mfg_so_audit_log where so_doc_no = $1 and action = 'turned_into_contract'`, [A])).n) === 1
  && Number((await one(`select count(*)::int as n from scm.mfg_so_status_changes where doc_no = $1 and to_status = 'RENO_CONFIRMED'`, [A])).n) === 1);
const again = await preview(plain(A));
same('A: read again, it is turned and only its payments are left', [again.turned, again.problems, again.posts, again.payments.map((p) => p.step)], [true, [], null, ['move', 'waiting']]);
await refusal('A: it is never turned twice', 'already_turned', () => tx((d) => M.turnOrderIntoContract(d, actor, plain(A), again.version)));

await tx((d) => M.turnOrderIntoContract(d, actor, inputB, pb.version));
const kb = await one(`select advance_account_code, golive_contract_sen, billed_before_golive_sen, autocount_received_sen, original_contract_sen from scm.reno_so_contracts where so_doc_no = $1`, [B]);
same('B: AutoCount’s accounts and figures', [(await headOf(B)).debtor_code, kb], ['302-M900', { advance_account_code: '481-V900', golive_contract_sen: RM(20000), billed_before_golive_sen: RM(2000), autocount_received_sen: RM(2000), original_contract_sen: RM(21000) }]);
check('B: what AutoCount collected is held once, by the contract', Number((await one(`select count(*)::int as n from scm.so_autocount_received where so_doc_no = $1`, [B])).n) === 0);
const bb = await M.billingView(db, B, CO);
same('B: the first 10% is 2,100: 2,000 billed by AutoCount, 100 still to bill', [bb.instalments[0].amountSen, bb.nextSeq], [RM(100), 1]);

await tx((d) => M.turnOrderIntoContract(d, actor, plain(C), pc.version));
const kc = await one(`select golive_contract_sen, billed_before_golive_sen, autocount_received_sen, advance_account_code from scm.reno_so_contracts where so_doc_no = $1`, [C]);
check('C: a baseline of 0, on an advance account under 480-0000', kc.golive_contract_sen === 0 && kc.billed_before_golive_sen === 0 && kc.autocount_received_sen === null && kc.advance_account_code.startsWith('480-'), JSON.stringify(kc));

/* H: signed in August; AutoCount booked the whole 15,000 (1,000 collected, 14,000 still owed) and took no income of it. */
const H = 'TC-SO-2608-907';
await db.q(`insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code) values ($1, '481-V950', 'VISTA H-1-1', 'LIABILITY', '481-0007')`, [CO]);
await debtor('302-M950', 'MR HASSAN (VISTA H-1-1)', '302-0000');
await order(H, '2026-08-05', await project('VISTA H-1-1', 'VISTA', 'H-1-1', 'The Conts', 'INHOUSE_RENOVATION'), { customer: 'MR HASSAN', unit: 'H-1-1', lines: [{ item: 'RN-WARDROBE', name: 'Wardrobe', qty: 1, price: RM(15000) }] });
await db.q(`insert into scm.so_autocount_received (so_doc_no, company_id, received_sen) values ($1, $2, $3)`, [H, CO, RM(1000)]);
await db.q(`insert into scm.sales_invoices (invoice_number, debtor_name, debtor_code, total_sen, status, opening_balance, company_id, created_by) values ('I-2608-907', 'MR HASSAN', '302-M950', $1, 'SENT', true, $2, $3)`, [RM(14000), CO, STAFF]);
await journal('JE-2608-9004', '2026-08-31', 'OPENING', 'OPENING-H', [{ a: '302-0000', d: RM(15000), c: 0 }, { a: '481-V950', d: 0, c: RM(15000) }]);
const inputH = { ...plain(H), customerCode: '302-M950', advanceAccountCode: '481-V950' };
const ph = await preview(inputH);
await tx((d) => M.turnOrderIntoContract(d, actor, inputH, ph.version));
const figuresH = () => one(`select golive_contract_sen, billed_before_golive_sen from scm.reno_so_contracts where so_doc_no = $1`, [H]);
same('H: all of it booked, none of it taken to income', await figuresH(), { golive_contract_sen: RM(15000), billed_before_golive_sen: 0 });
const bh = await M.billingView(db, H, CO);
same('H: so all of it is to bill, from the first instalment', [bh.nextSeq, bh.billedSen, await M.netBilledSql(db, H), bh.instalments.map((i) => i.amountSen)], [1, 0, 0, [RM(1500), RM(7500), RM(5250), RM(750)]]);
same('H: and the 1,000 AutoCount collected counts as paid', [bh.paidBeforeGoLiveSen, bh.receivedSen], [RM(1000), RM(1000)]);

/* ---------- New Sales Order: a live order is a contract at once ---------- */
await db.q(`insert into app_settings (key, value) values ('projects_mode', 'renovation') on conflict (key) do update set value = excluded.value`);
await debtor('302-W900', 'MS WONG (VISTA F-6-6)', '302-0000');
const projectE = await project('VISTA E-5-5', 'VISTA', 'E-5-5', 'The Conts', 'INHOUSE_RENOVATION');
const projectF = await project('VISTA F-6-6', 'VISTA', 'F-6-6', 'The Conts', 'INHOUSE_RENOVATION');
const projectG = await project('VISTA G-7-7', 'VISTA', 'G-7-7', 'Dream Crafter', null);
const noBrand = await project('VISTA H-8-8', 'VISTA', 'H-8-8', null, null);
const stages = (...bps) => bps.map((pctBp, i) => ({ seq: i + 1, label: `Stage ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'stage_start' }));
/** A New Sales Order form filled in; `over` changes the order, `reno` its renovation block. */
const form = (docNo, projectId, unit, over = {}, reno = {}) => ({
  docNo, soDate: '2026-12-21', asDraft: false, debtorName: 'MS KOH', phone: '0100000000', address1: unit, address2: 'JALAN VISTA', customerState: 'SELANGOR', city: 'SHAH ALAM', postcode: '40000',
  items: [{ itemCode: 'RN-WARDROBE', qty: 2, unitPriceSen: RM(4500), room: 'Kitchen' }, { itemCode: 'RN-CURTAIN', qty: 1, unitPriceSen: RM(1000) }], ...over,
  renovation: { projectId, building: 'VISTA', unitNo: unit, propertyType: 'Condominium', layoutLabel: '2 Bedrooms', bedrooms: 2, bathrooms: 1, builtUpSqft: 800, roomSections: ['Kitchen'], instalments: stages(1000, 5000, 3500, 500), ...reno },
});
let permissions = ['scm.renovation.terms'];
const env = { DB: M.d1Compat(() => sql), DATABASE_URL: `postgres://postgres@127.0.0.1:${PORT}/postgres?application_name=hyperdrive.local` };
const app = new M.Hono();
app.use('*', async (c, next) => {
  /* The ledger is out of reach here, as on a bad day: the order must still be saved and signed. It is posted further down. */
  const vars = { companyId: CO, allowedCompanyIds: [CO], companyCode: 'HOUZS', user: { id: STAFF }, houzsUser: { id: 1, name: 'Check Runner', permissions }, supabase: { from() { throw new Error('no ledger here'); } } };
  for (const [k, v] of Object.entries(vars)) c.set(k, v);
  await next();
});
/* The sales order routes' own steps around these functions; the insert stands in for createSalesOrderCore. */
app.post('/', async (c) => {
  const body = await c.req.json();
  const reno = await M.startNewOrder(c, body);
  if (reno.refusal) return reno.refusal;
  await order(body.docNo, body.soDate, null, { customer: body.debtorName, unit: null, terms: [], lines: body.items.map((i) => ({ item: i.itemCode, name: i.itemCode, qty: i.qty, price: i.unitPriceSen })) });
  await db.q(`update scm.mfg_sales_orders set phone = $2, status = $3 where doc_no = $1`, [body.docNo, body.phone, body.asDraft ? 'DRAFT' : body.status ?? 'CONFIRMED']);
  return c.json({ docNo: body.docNo, ...await reno.finish(body.docNo) }, 201);
});
app.patch('/:docNo/confirm', async (c) => {
  const docNo = c.req.param('docNo');
  const problems = await M.confirmProblems(c, docNo, [{ code: 'venue_required', message: 'Venue is required.', field: 'Venue' }]);
  if (problems.length) return c.json({ problems }, 422);
  await db.q(`update scm.mfg_sales_orders set status = 'CONFIRMED', version = version + 1 where doc_no = $1`, [docNo]);
  return M.signConfirmed(c, docNo, c.json({ salesOrder: { doc_no: docNo, status: 'CONFIRMED' }, version: 2, vpBrand: { ask: true } }));
});
const send = async (method, path, body) => {
  const waiting = [];
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }, env, { waitUntil: (p) => waiting.push(p), passThroughOnException() {} });
  await Promise.allSettled(waiting);
  return { status: res.status, body: await res.json() };
};
const save = (body) => send('POST', '/', body);
const codes = (r) => [r.status, (r.body.problems ?? []).map((p) => p.code)];
const kindOf = async (docNo) => { const o = await one(`select so_kind, status::text as status from scm.mfg_sales_orders where doc_no = $1`, [docNo]); return o ? [o.so_kind, o.status] : null; };

const { renovation: _none, ...plainForm } = form('TC-SO-2612-900', projectE, 'E-5-5');
same('new: a live order from a screen without the form is refused', codes(await save(plainForm)), [422, ['renovation_form_required']]);
same('new: a page from before the rule is told to reload', codes(await save(form('TC-SO-2612-900', projectE, 'E-5-5', {}, { instalments: undefined }))), [422, ['page_outdated']]);
const bareForm = await save(form('TC-SO-2612-900', null, 'E-5-5', { phone: '', items: [{ itemCode: 'RN-CURTAIN', qty: 1, unitPriceSen: 0 }] }, { layoutLabel: '', instalments: [] }));
same('new: everything missing is said at once', [bareForm.status, bareForm.body.problems.map((p) => p.message)], [422, ['Phone number is required.', 'Layout is required.',
  'Project is required. No project yet? Save this as a draft, open its project from the draft, then confirm it.', 'Payment terms are required.', 'The order has no price yet. Put a price on the items, or save it as a draft.']]);
same('new: instalments that miss 100%', codes(await save(form('TC-SO-2612-900', projectE, 'E-5-5', {}, { instalments: stages(5000, 4000) }))), [422, ['payment_terms_invalid']]);
same('new: a project without a brand', codes(await save(form('TC-SO-2612-900', noBrand, 'H-8-8'))), [422, ['project_brand_required']]);
same('new: a project that does not exist', codes(await save(form('TC-SO-2612-900', 999999, 'E-5-5'))), [422, ['project_not_found']]);
permissions = [];
same('new: a split of one’s own needs the right to set terms', codes(await save(form('TC-SO-2612-900', projectE, 'E-5-5'))), [422, ['custom_terms_forbidden']]);
permissions = ['scm.renovation.terms'];
same('new: nothing was written by any of them', await kindOf('TC-SO-2612-900'), null);

const E = 'TC-SO-2612-901';
const savedE = await save(form(E, projectE, 'E-5-5'));
same('E: saved and signed; the ledger’s absence is reported, not thrown', [savedE.status, savedE.body.termsSaved, savedE.body.renovationInfoSaved, savedE.body.contract?.signed, savedE.body.contract?.payments?.ok, savedE.body.contract?.posting?.status], [201, true, undefined, true, false, 'post_failed']);
const he = await headOf(E);
const accountE = await one(`select name, control_account from scm.debtors where company_id = 1 and code = $1`, [he.debtor_code]);
same('E: a renovation contract of RM 10,000 on its own customer account', [he.so_kind, he.status, he.branding, he.local_total_sen, accountE], ['RENOVATION', 'RENO_CONFIRMED', 'The Conts', RM(10000), { name: 'MS KOH (VISTA E-5-5)', control_account: '302-0000' }]);
const ce = await M.readContract(db, E, CO);
same('E: its rooms, its project and its terms', [ce.sections.map((s) => [s.heading, s.lines.length]), (await one('select project_id::int as p from scm.mfg_sales_orders where doc_no = $1', [E])).p, (await M.billingView(db, E, CO)).instalments.map((i) => i.amountSen)],
  [[['Kitchen', 1], ['Other items', 1]], Number(projectE), [RM(1000), RM(5000), RM(3500), RM(500)]]);

const second = 'TC-SO-2612-902';
const saved2 = await save(form(second, projectE, 'E-5-5', { status: 'READY_TO_SHIP' }));
const h2 = await headOf(second);
check('a second order of the project, its goods already in stock, signs on accounts of its own', saved2.body.contract?.signed === true && h2.status === 'RENO_CONFIRMED' && h2.debtor_code !== he.debtor_code, JSON.stringify([saved2.body, h2]));

const F = 'TC-SO-2612-903';
const savedF = await save(form(F, projectF, 'F-6-6'));
check('F: AutoCount has an account for the unit, so it stays an ordinary order for finance', savedF.status === 201 && savedF.body.contract?.signed === false && savedF.body.contract.reason.includes('302-W900'), JSON.stringify(savedF.body));
same('F: with its project and terms, ready for the button', [await kindOf(F), (await preview({ ...plain(F), customerCode: '302-W900' })).problems], [['STANDARD', 'CONFIRMED'], []]);
const early = 'TC-SO-2611-905';
const savedEarly = await save(form(early, projectG, 'G-7-7', { soDate: '2026-11-10' }));
same('one dated before go-live is left to finance too', [savedEarly.body.contract, await kindOf(early)], [{ signed: false, reason: 'It is dated before go-live, so AutoCount may have booked it already.' }, ['STANDARD', 'CONFIRMED']]);

const G = 'TC-SO-2612-904';
const draftG = await save(form(G, null, 'G-7-7', { asDraft: true, items: [{ itemCode: 'RN-CURTAIN', qty: 1, unitPriceSen: 0 }] }, { layoutLabel: '', instalments: [] }));
same('G: a draft asks for none of it and is not signed', [draftG.status, draftG.body, await kindOf(G)], [201, { docNo: G }, ['STANDARD', 'DRAFT']]);
same('a draft from another screen saves as before', [(await save({ ...plainForm, docNo: 'TC-SO-2612-905', asDraft: true })).body, await kindOf('TC-SO-2612-905')], [{ docNo: 'TC-SO-2612-905' }, ['STANDARD', 'DRAFT']]);
const early2 = await send('PATCH', `/${G}/confirm`);
same('G: confirming it says what is missing, and never asks for a venue', [early2.status, early2.body.problems.map((p) => p.message), await kindOf(G)], [422, ['Layout is required.',
  'Project is required. Choose it, or open a new one, in the Project card.', 'Payment terms are required.', 'The order has no price yet. Put a price on its items.'], ['STANDARD', 'DRAFT']]);
await db.q(`update scm.mfg_sales_orders set project_id = $2, layout_label = 'Studio', mattress_sofa_sen = $3, local_total_sen = $3, total_revenue_sen = $3, subtotal_sen = $3, balance_sen = $3 where doc_no = $1`, [G, projectG, RM(800)]);
await db.q(`update scm.mfg_sales_order_items set unit_price_sen = $2, total_sen = $2, total_inc_sen = $2, balance_sen = $2 where doc_no = $1`, [G, RM(800)]);
await db.q(`insert into scm.reno_doc_instalments (so_doc_no, seq, label, pct_bp, company_id) values ($1, 1, 'Full', 10000, $2)`, [G, CO]);
const confirmedG = await send('PATCH', `/${G}/confirm`);
same('G: complete, it is confirmed and signed; the answer carries the order as it is now', [confirmedG.status, confirmedG.body.contract?.signed, confirmedG.body.salesOrder.status, confirmedG.body.version, 'vpBrand' in confirmedG.body],
  [200, true, 'RENO_CONFIRMED', (await headOf(G)).version, false]);

/* A contract cancelled here leaves its accounts behind. They are not AutoCount's, so the unit's next order still signs. */
await db.q(`update scm.mfg_sales_orders set status = 'CANCELLED' where doc_no = $1`, [G]);
const G2 = 'TC-SO-2612-906';
const savedG2 = await save(form(G2, projectG, 'G-7-7'));
check('a unit whose earlier contract was cancelled signs again', savedG2.body.contract?.signed === true && (await kindOf(G2))[1] === 'RENO_CONFIRMED', JSON.stringify(savedG2.body));

/* ---------- the books, on the rows left behind ---------- */
const tables = {};
for (const t of ['accounts', 'acc_account_roles', 'acc_acquirers', 'acc_company_settings', 'debtors', 'mfg_sales_orders', 'mfg_sales_order_items', 'mfg_sales_order_payments', 'acc_official_receipts', 'reno_so_contracts',
  'reno_revenue_allocations', 'acc_bank_statement_matches', 'acc_bank_statement_lines', 'acc_bank_month_locks', 'journal_entries', 'journal_entry_lines', 'acc_sub_departments']) {
  tables[t] = (await db.q(`select to_jsonb(x) as r from scm.${t} x`)).map((x) => x.r);
}
tables.companies = (await db.q('select to_jsonb(x) as r from public.companies x')).map((x) => x.r);
const sb = M.fakeSb(tables);
const balance = (of) => sb.tables.journal_entry_lines.filter(of).reduce((s, l) => s + Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0), 0);
const bankBefore = balance((l) => l.account_code === '310-0010');
const booked = {};
for (const [doc, date] of [[A, '2026-11-27'], [B, '2026-11-30'], [C, '2026-11-09'], [E, '2026-12-21'], [G2, '2026-12-21']]) {
  booked[doc] = await M.bookPaymentsOnCustomer(sb, { companyId: CO, soDocNo: doc });
  const r = await M.postContractChange(sb, { companyId: CO, soDocNo: doc, date, actor: 'x' });
  check(`${doc}: the contract posts`, r.ok && r.status === 'posted', JSON.stringify(r));
  check(`${doc}: and is in step`, (await M.contractPostingState(sb, { companyId: CO, soDocNo: doc })).status === 'in_step');
}
same('A: its payment moved, the other still waits', booked[A].payments.map((p) => [p.status, p.bankLines]), [['moved', 1], ['waiting', 0]]);
same('A: the other customer is left with nothing; its own owes the contract less the payment', [balance((l) => l.party_code === '302-L900'), balance((l) => l.party_code === ta.customerCode)], [0, RM(17000 - 3000)]);
same('A: the bank statement line names the new entry', [sb.tables.acc_bank_statement_matches[0].je_no, sb.tables.acc_bank_statement_lines[0].posted_je_no], [booked[A].payments[0].jeNo, booked[A].payments[0].jeNo]);
same('B: the advance ends at the contract less what AutoCount took to income', balance((l) => l.account_code === '481-V900'), -RM(21000 - 2000));
const customerC = (await headOf(C)).debtor_code;
same('C: its payment is booked at last; it owes the rest', [booked[C].payments.map((p) => p.status), balance((l) => l.party_code === customerC)], [['booked'], RM(12000 - 1200)]);
same('E: signed from the form, its customer owes the whole of it', balance((l) => l.party_code === he.debtor_code), RM(10000));
same('the bank moved only by C’s payment', balance((l) => l.account_code === '310-0010') - bankBefore, RM(1200));

/* ---------- finance's go-live upload: what AutoCount had taken of a contract ---------- */
const upload = async (sen) => [
  await M.applyRenoOpening(sb, CO, [{ soDocNo: H, debtorCode: '302-M950', advanceAccountCode: '481-V950', billedBeforeGoLiveSen: sen }], tx),
  (await figuresH()).billed_before_golive_sen, (await M.billingView(db, H, CO)).nextSeq, await M.netBilledSql(db, H)];
same('H: a figure is what is billed already: 1,500 is the first instalment', await upload(RM(1500)), [{ ok: true, applied: 1 }, RM(1500), 2, RM(1500)]);
same('H: 0 or blank is not given, and reads as billed whole, as it always did', await upload(0), [{ ok: true, applied: 1 }, null, null, RM(15000)]);
check('every journal balances', sb.tables.journal_entries.every((e) => sb.tables.journal_entry_lines.filter((l) => String(l.journal_entry_id) === String(e.id)).reduce((s, l) => s + Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0), 0) === 0));

console.log(`\n${passes} passed, ${fails} failed`);
await sql.end();
await server.stop();
process.exit(fails ? 1 : 0);
