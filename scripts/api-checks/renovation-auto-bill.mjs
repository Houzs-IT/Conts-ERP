// The system invoices a renovation instalment once it is paid in full (engine/backend/src/scm/lib/renovation-auto-bill.ts,
// routes/renovation-auto-bill.ts and the routes that call it), end to end on an in-memory Postgres (PGlite) built from migrations-pg: a confirmed
// receipt finds its contract, every instalment the money covers is billed on the day it was paid, its journal is posted, and
// what a person has to decide is left and listed. Every name and figure is made up.
// No staging, no production, no secrets: the database lives and dies in this process.
//
// Run: node scripts/api-checks/renovation-auto-bill.mjs
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.RENO_CHECK_PORT ?? 55439);

const out = await build({
  stdin: {
    contents: ['db', 'so', 'from-order', 'billing', 'vo', 'validate', 'auto-bill', 'auto-bill-run'].map((f) => `export * from './engine/backend/src/scm/lib/renovation-${f}.ts';`).join('\n')
      + `\nexport { fakeSb } from './engine/backend/src/scm/lib/fake-postgrest.ts';
      export { noteNewlyConfirmed } from './engine/backend/src/acc/newly-confirmed.ts';
      export { billNewlyConfirmed, billPaidAfterConfirm, billPaidOnContract } from './engine/backend/src/scm/routes/renovation-auto-bill.ts';
      export { renovation } from './engine/backend/src/scm/routes/renovation.ts';
      export { postContractChange } from './engine/backend/src/acc/reno-ledger.ts';
      export { postSiRevenue, reverseSiRevenue } from './engine/backend/src/scm/lib/post-si-revenue.ts';
      export { recomputeSiPaid } from './engine/backend/src/scm/lib/si-order-deposit.ts';
      export { addCustomerCredit, creditFromCancelledSi, reconcileSiOverpay } from './engine/backend/src/scm/lib/customer-credits.ts';
      export { projectLimit } from './engine/backend/src/conts/project-limit.ts';
      export { renoProjectRows } from './engine/backend/src/acc/reno-projects.ts';
      export { d1Compat } from './engine/backend/src/db/d1-compat.ts';
      export { Hono } from './engine/backend/node_modules/hono';`,
    resolveDir: root, loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error',
});
const tmp = mkdtempSync(join(tmpdir(), 'reno-auto-'));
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

/* The fake client has no number counter, and says so for every number. */
const warn = console.warn;
console.warn = (...a) => { if (!String(a[0]).startsWith('[doc-no]')) warn(...a); };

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
const server = new PGLiteSocketServer({ db: pg, port: PORT, maxConnections: 200 });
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
const person = { name: 'Check Runner', staffId: STAFF, userId: null, companyId: CO, docPrefix: 'TC-' };
await db.q(`insert into scm.acc_company_settings (company_id, ledger_start_date, documents_cutover_date) values ($1, '2026-09-01', '2026-11-16')
  on conflict (company_id) do update set ledger_start_date = excluded.ledger_start_date, documents_cutover_date = excluded.documents_cutover_date`, [CO]);
for (const [code, name, type, parent, special] of [
  ['301-0000', 'DREAM CRAFTER CUSTOMERS', 'ASSET', null, 'SDC'], ['302-0000', 'THE CONTS CUSTOMERS', 'ASSET', null, 'SDC'], ['310-0010', 'A BANK', 'ASSET', null, null],
  ['480-0000', 'ADVANCES (DREAM CRAFTER)', 'LIABILITY', null, null], ['481-0000', 'ADVANCES (THE CONTS)', 'LIABILITY', null, null],
  ['481-0007', 'ADVANCES JULY', 'LIABILITY', '481-0000', null], ['481-V950', 'VISTA H-1-1', 'LIABILITY', '481-0007', null], ['501-9001', 'RENOVATION SALES', 'REVENUE', null, null],
  ['611-9001', 'RENOVATION PURCHASES', 'EXPENSE', null, null],
]) {
  await db.q(`insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, special_type) values ($1, $2, $3, $4, $5, $6)`, [CO, code, name, type, parent, special]);
}
await db.q(`insert into scm.debtors (company_id, code, name, control_account) values ($1, '302-M950', 'MR HASSAN (VISTA H-1-1)', '302-0000')`, [CO]);
for (const [code, name, cat] of [['RN-WARDROBE', 'Wardrobe', 'ACCESSORY'], ['RN-SERVICE', 'Project management', 'SERVICE']]) {
  await db.q(`insert into scm.mfg_products (id, code, name, category, company_id) values ($1, $2, $3, $4::scm.mfg_product_category, $5) on conflict (id) do nothing`, [`mfg-${code.toLowerCase()}`, code, name, cat, CO]);
}
await db.q(`insert into scm.acc_item_group_accounts (company_id, group_code, sales_account, sales_return_account, purchase_account, purchase_return_account)
  select distinct $1::int, category_group, '501-9001', '501-9001', '611-9001', '611-9001' from scm.mfg_products where company_id = $1`, [CO]);

/** An ordinary confirmed order of RM `price`, split 10/50/35/5, turned into the contract it is. */
async function contract(docNo, soDate, unit, price, over = {}) {
  const { id: projectId } = await one(`insert into public.projects (name, stage, building, unit_no, brand, finance_kind, company_id) values ($1, 'design', 'VISTA', $2, 'The Conts', 'INHOUSE_RENOVATION', $3) returning id`, [`VISTA ${unit}`, unit, CO]);
  await db.q(`insert into scm.mfg_sales_orders (doc_no, so_date, company_id, so_kind, status, debtor_name, project_id, building, unit_no, agent, room_sections,
      mattress_sofa_sen, local_total_sen, balance_sen, total_revenue_sen, subtotal_sen)
    values ($1, $2::date, $3, 'STANDARD', 'CONFIRMED', 'MS TAN', $4, 'VISTA', $5, 'SALES ONE', '[]'::jsonb, $6, $6, $6, $6, $6)`, [docNo, soDate, CO, projectId, unit, price]);
  await db.q(`insert into scm.mfg_sales_order_items (doc_no, company_id, line_no, line_date, item_group, item_code, description, uom, qty, unit_price_sen, total_sen, total_inc_sen, balance_sen, debtor_name)
    values ($1, $2, 1, $3::date, 'mattress_sofa', 'RN-WARDROBE', 'Wardrobe', 'UNIT', 1, $4, $4, $4, $4, 'MS TAN')`, [docNo, CO, soDate, price]);
  for (const [i, bp] of [1000, 5000, 3500, 500].entries()) {
    await db.q(`insert into scm.reno_doc_instalments (so_doc_no, seq, label, pct_bp, company_id) values ($1, $2, $3, $4, $5)`, [docNo, i + 1, `Stage ${i + 1}`, bp, CO]);
  }
  await over.before?.();
  const input = { soDocNo: docNo, customerCode: null, advanceAccountCode: null, receivedSen: null, ...over.input };
  const facts = await M.readTurnFacts(db, CO, input);
  const preview = M.turnPreview(facts, input, await M.suggestAccounts(db, CO, facts));
  if (preview.problems.length) throw new Error(`${docNo}: ${preview.problems.join(' ')}`);
  await tx((d) => M.turnOrderIntoContract(d, person, input, preview.version));
  return docNo;
}
let receiptNo = 0;
/** Money on the order: FORMAL is confirmed by finance, DRAFT is not yet. The receipt's id is what a confirm notes. */
async function pay(docNo, paidAt, sen, status = 'FORMAL') {
  const { id } = await one(`insert into scm.mfg_sales_order_payments (so_doc_no, paid_at, method, amount_sen, company_id) values ($1, $2::date, 'transfer', $3, $4) returning id::text as id`, [docNo, paidAt, sen, CO]);
  return receipt('SOPAY', id, docNo, sen, status);
}
async function receipt(source, paymentId, docNo, sen, status) {
  receiptNo += 1;
  const r = await one(`insert into scm.acc_official_receipts (company_id, or_number, status, payment_source, payment_id, doc_no, amount_sen, channel_account_code) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [CO, `OR-${receiptNo}`, status, source, paymentId, docNo, sen, status === 'FORMAL' ? '310-0010' : null]);
  return Number(r.id);
}
const confirmReceipt = (id) => db.q(`update scm.acc_official_receipts set status = 'FORMAL', channel_account_code = '310-0010' where id = $1`, [id]);

/* ---------- the ledger's client ---------- */
/* It answers like PostgREST. What it writes goes to SQL (an invoice, its payments, the customer's credit, a receipt, a
   journal and the income it split), since the billing reads it there; what SQL has committed by then is copied over before
   each of its reads. */
const THROUGH = ['sales_invoices', 'sales_invoice_payments', 'customer_credits', 'acc_official_receipts', 'journal_entries', 'journal_entry_lines', 'reno_revenue_allocations'];
const tables = {};
const COPIED = ['public.companies', 'public.projects', ...['accounts', 'acc_account_roles', 'acc_item_group_accounts', 'acc_company_settings', 'debtors', 'mfg_products', 'mfg_sales_orders', 'mfg_sales_order_items',
  'mfg_sales_order_payments', 'reno_so_contracts', 'reno_doc_sections', 'reno_doc_lines', 'reno_doc_instalments', 'reno_instalment_bills', 'reno_contract_credits', 'sales_invoice_items', ...THROUGH].map((t) => `scm.${t}`)];
const keyOf = (r) => String(r.id ?? r.doc_no ?? r.so_doc_no ?? r.account_code ?? r.group_code ?? r.role ?? r.company_id);
let copiedAt = null;
async function copyOver() {
  const { at } = await one('select pg_snapshot_xmax(pg_current_snapshot())::text as at');
  if (at === copiedAt) return; // nothing committed since
  copiedAt = at;
  for (const name of COPIED) {
    const rows = (await db.q(`select to_jsonb(x) as r from ${name} x`)).map((x) => x.r);
    const t = name.split('.')[1];
    const before = new Map((tables[t] ??= []).map((r) => [keyOf(r), r]));
    for (const r of rows) {
      const old = before.get(keyOf(r));
      if (!old) tables[t].push(r);
      else Object.assign(old, r);
    }
    if (THROUGH.includes(t)) { // and what was deleted goes
      const still = new Set(rows.map(keyOf));
      tables[t].splice(0, Infinity, ...tables[t].filter((r) => still.has(keyOf(r))));
    }
  }
}
await copyOver();
const memory = M.fakeSb(tables);
/** An insert, an update or a delete (their filters are all `eq`) of a table SQL reads. */
async function writeThrough(table, calls) {
  const [verb, [given]] = calls.find(([k]) => ['insert', 'update', 'delete'].includes(k));
  const eq = calls.filter(([k]) => k === 'eq').map(([, a]) => a);
  const where = (from) => eq.map(([c], i) => `x.${c}::text = $${i + from}`).join(' and ');
  const values = eq.map(([, v]) => String(v));
  if (verb === 'delete') {
    await db.q(`delete from scm.${table} x where ${where(1)}`, values);
    return { data: null, error: null };
  }
  const written = [];
  for (const row of Array.isArray(given) ? given : [given]) {
    const cols = Object.keys(row).filter((c) => row[c] !== undefined);
    const text = verb === 'insert'
      ? `insert into scm.${table} as x (${cols}) select ${cols} from jsonb_populate_record(null::scm.${table}, $1::text::jsonb) returning to_jsonb(x.*) as r`
      : `update scm.${table} x set ${cols.map((c) => `${c} = v.${c}`)} from jsonb_populate_record(null::scm.${table}, $1::text::jsonb) v where ${where(2)} returning to_jsonb(x.*) as r`;
    written.push(...(await db.q(text, [JSON.stringify(row), ...(verb === 'insert' ? [] : values)])).map((x) => x.r));
  }
  return { data: calls.some(([k]) => k === 'single' || k === 'maybeSingle') ? written[0] ?? null : written, error: null };
}
/** Another request's work, done once while the next journal is being written. */
let meanwhile = null;
async function answer(calls) {
  const [, [table]] = calls[0];
  const does = (...verbs) => THROUGH.includes(table) && calls.some(([k]) => verbs.includes(k));
  if (meanwhile && table === 'journal_entries' && does('insert')) {
    const other = meanwhile;
    meanwhile = null;
    await other();
  }
  if (does('upsert') || (does('delete') && !calls.some(([k]) => k === 'eq'))) throw new Error(`nothing here writes ${table} that way yet`);
  if (does('insert', 'update', 'delete')) return writeThrough(table, calls);
  await copyOver();
  return calls.reduce((x, [k, a]) => x[k](...a), memory);
}
const replay = (calls) => new Proxy(() => {}, {
  get: (_f, key) => (key === 'then' ? (ok, no) => answer(calls).then(ok, no) : (...a) => replay([...calls, [key, a]])),
});
const env = { DB: M.d1Compat(() => sql), DATABASE_URL: `postgres://postgres@127.0.0.1:${PORT}/postgres?application_name=hyperdrive.local` };
/** A request: its own database client, the company it is for, and the work it leaves behind. */
function call() {
  const sb = { from: (t) => replay([['from', [t]]]), rpc: (...a) => replay([['rpc', a]]), schema: () => sb };
  const waiting = [];
  const vars = { supabase: sb, companyId: CO, allowedCompanyIds: [CO], companyCode: 'TC', user: { id: STAFF }, houzsUser: { id: 1, name: 'Finance', permissions: [] } };
  return { sb, vars, waiting, c: { env, get: (k) => vars[k], executionCtx: { waitUntil: (p) => waiting.push(p) } } };
}
/** Finance confirms these receipts in one request, and the screen waits for what is invoiced. */
async function confirmAndBill(...receiptIds) {
  const { c, sb } = call();
  for (const id of receiptIds) { await confirmReceipt(id); M.noteNewlyConfirmed(sb, id); }
  const r = await M.billNewlyConfirmed(c);
  return r && { on: r.on, issued: r.issued.map((i) => [i.seq, i.amountSen, i.invoiceDate, i.notPosted]) };
}
const listed = async (docNo) => (await M.listPaidStages(db, CO, '2026-12-29')).filter((r) => r.soDocNo === docNo).map((r) => [r.seq, r.amountSen, r.invoiceDate, r.why]);
const invoiceOn = async (receiptId) => (await one('select invoice_no from scm.acc_official_receipts where id = $1', [receiptId])).invoice_no;
/** What an invoice is paid after a payment is recorded on it or deleted, and what is over as the customer's credit. */
async function paidNow(invoiceId) {
  const { sb } = call();
  await M.recomputeSiPaid(sb, invoiceId);
  await M.reconcileSiOverpay(sb, invoiceId);
}
/** Money recorded on an invoice, as POST /sales-invoices/:id/payments does. */
async function payInvoice({ id, no }, paidAt, sen) {
  const paid = await one(`insert into scm.sales_invoice_payments (sales_invoice_id, paid_at, method, amount_sen, company_id) values ($1::uuid, $2::date, 'transfer', $3, $4) returning id::text as id`, [id, paidAt, sen, CO]);
  await paidNow(id);
  return receipt('SIPAY', paid.id, no, sen, 'DRAFT');
}
/** An invoice cancelled, as PATCH /sales-invoices/:id/status does: out of the books, and all it was paid is the customer's credit. */
async function cancelInvoice({ id, no }) {
  const { sb } = call();
  const si = await one(`update scm.sales_invoices set status = 'CANCELLED' where id = $1::uuid returning paid_sen, debtor_code, debtor_name`, [id]);
  await M.reverseSiRevenue(sb, no);
  await M.creditFromCancelledSi(sb, { siId: id, siNumber: no, debtorCode: si.debtor_code, debtorName: si.debtor_name, paidSen: si.paid_sen });
}
const billsOf = (docNo) => db.q(`select b.seq, b.amount_sen::int as sen, b.invoice_date::text as day, si.id::text as id, si.invoice_number as no, si.paid_sen, si.status::text as status, b.created_by as by_name from scm.reno_instalment_bills b join scm.sales_invoices si on si.id = b.sales_invoice_id where b.so_doc_no = $1 order by b.seq`, [docNo]);
const signed = async (docNo, date) => { const { sb } = call(); return M.postContractChange(sb, { companyId: CO, soDocNo: docNo, date, actor: 'x' }); };

/* ---------- switched off ---------- */
const A = await contract('TC-SO-2611-901', '2026-11-27', 'A-10-5', RM(17000));
same('A: its instalments', (await M.billingView(db, A, CO)).instalments.map((i) => i.amountSen), [RM(1700), RM(8500), RM(5950), RM(850)]);
same('A: the contract is in the books', (({ ok, status, reason }) => [ok, status, reason])(await signed(A, '2026-11-27')), [true, 'posted', undefined]);
const a1 = await pay(A, '2026-12-03', RM(1700), 'DRAFT');
const a2 = await pay(A, '2026-12-10', RM(8499.5), 'DRAFT');
same('money finance has not confirmed covers nothing', await listed(A), []);
check('it starts switched off', (await M.autoBillOn(db, CO)) === false);
same('off: a confirm invoices nothing and says so, so the screen offers the next instalment as before', await confirmAndBill(a1), { on: false, issued: [] });
same('off: it is listed, with the day it was paid', await listed(A), [[1, RM(1700), '2026-12-03', 'ready']]);
same('off: nothing after a contract is signed either', await M.billPaidOnContract(call().c, sql, A), []);
same('and nothing was billed', await billsOf(A), []);

/* ---------- switched on ---------- */
await tx((d) => M.setAutoBill(d, person, true));
check('it is switched on', await M.autoBillOn(db, CO));
same('on: the next confirm invoices every instalment paid in full, each on the day it was paid; 50 sen short is paid', await confirmAndBill(a2),
  { on: true, issued: [[1, RM(1700), '2026-12-03', null], [2, RM(8500), '2026-12-10', null]] });
const billsA = await billsOf(A);
same('they are numbered in their month and carry the system’s name', billsA.map((b) => [/^TC-SI-2612-\d{3}$/.test(b.no), b.day, b.by_name]), [[true, '2026-12-03', M.SYSTEM_BILLER], [true, '2026-12-10', M.SYSTEM_BILLER]]);
const journalOf = (no) => tables.journal_entries.filter((e) => e.source_doc_no === no && e.source_type === 'SI');
same('each is in the books once, on its own date', billsA.map((b) => journalOf(b.no).map((e) => e.entry_date)), [['2026-12-03'], ['2026-12-10']]);
same('the first reads PAID; the second still owes its 50 sen', billsA.map((b) => b.status), ['PAID', 'PARTIALLY_PAID']);
same('the receipt names the invoice it pays, not the order alone', await invoiceOn(a2), billsA[1].no);
same('a second look finds nothing', [await M.billPaidOnContract(call().c, sql, A), await listed(A)], [[], []]);
same('a request that confirmed nothing is not asked', await M.billNewlyConfirmed(call().c), null);

/* The bank reconciliation page answers first; the invoice follows. */
const a3 = await pay(A, '2026-12-20', RM(5950), 'DRAFT');
{
  const { c, sb, waiting } = call();
  await M.billPaidAfterConfirm(c, async () => { await confirmReceipt(a3); M.noteNewlyConfirmed(sb, a3); });
  check('another confirm leaves the invoice to follow its answer', waiting.length === 1);
  await Promise.all(waiting);
}
same('and it follows', (await billsOf(A)).map((b) => [b.seq, b.sen, b.day]), [[1, RM(1700), '2026-12-03'], [2, RM(8500), '2026-12-10'], [3, RM(5950), '2026-12-20']]);
await pay(A, '2026-12-22', RM(849.4));
same('50 sen here and 60 there is over RM 1 short: the last one waits', await listed(A), []);

same('money taken on an invoice finds its contract too', await confirmAndBill(await payInvoice((await billsOf(A))[2], '2026-12-23', RM(1.1))), { on: true, issued: [[4, RM(850), '2026-12-23', null]] });

/* ---------- held ---------- */
const H = await contract('TC-SO-2611-902', '2026-11-28', 'B-2-2', RM(20000));
await signed(H, '2026-11-28');
await tx((d) => M.setBillHold(d, person, H, true));
same('held: a confirm leaves it alone', await confirmAndBill(await pay(H, '2026-12-05', RM(2000), 'DRAFT')), { on: true, issued: [] });
same('held: it is listed as held, by whom', [await listed(H), (await M.listPaidStages(db, CO)).find((r) => r.soDocNo === H).heldBy], [[[1, RM(2000), '2026-12-05', 'held']], 'Check Runner']);
const heldState = await M.autoBillState(db, CO, await M.billingView(db, H, CO), '2026-12-29');
same('held: its page says what would be invoiced', [heldState.on, heldState.held, heldState.ready], [true, true, [{ seq: 1, label: 'Stage 1', amountSen: RM(2000), invoiceDate: '2026-12-05' }]]);
same('held: Issue on Self-check leaves it too', (await M.billPaidStages({ sql, sb: call().sb }, { actor: person, soDocNos: [H], person: true })).issued, []);
await tx((d) => M.setBillHold(d, person, H, false));
same('no longer held: it is invoiced, in the name of whoever let go', [(await M.billPaidOnContract(call().c, sql, H, person)).map((i) => [i.seq, i.invoiceDate, i.notPosted]), (await billsOf(H)).map((b) => b.by_name)], [[[1, '2026-12-05', null]], ['Check Runner']]);
same('its History says who held it and who let go', (await db.q(`select note from scm.mfg_so_audit_log where so_doc_no = $1 and note ilike 'Invoices %' order by created_at`, [H])).map((r) => r.note.split(':')[0]), ['Invoices held', 'Invoices no longer held']);
await refusal('a contract of nobody’s cannot be held', 'so_not_found', () => tx((d) => M.setBillHold(d, person, 'TC-SO-0000-000', true)));

/* ---------- what a person has to decide ---------- */
const [{ no: heldBill, id: heldBillId }] = await db.q(`select invoice_number as no, sales_invoice_id::text as id from scm.reno_instalment_bills where so_doc_no = $1`, [H]);
await db.q(`update scm.sales_invoices set status = 'CANCELLED' where id = $1::uuid`, [heldBillId]);
same('an invoice somebody cancelled is not issued again by itself', await confirmAndBill(await pay(H, '2026-12-08', RM(10000), 'DRAFT')), { on: true, issued: [] });
same('it is listed, with the one that was cancelled', (await M.listPaidStages(db, CO)).filter((r) => r.soDocNo === H).map((r) => [r.seq, r.why, r.docNo]), [[1, 'cancelled', heldBill]]);

const V = await contract('TC-SO-2611-903', '2026-11-28', 'C-3-3', RM(10000));
await signed(V, '2026-11-28');
same('V: two instalments at once', await confirmAndBill(await pay(V, '2026-12-01', RM(6000), 'DRAFT')), { on: true, issued: [[1, RM(1000), '2026-12-01', null], [2, RM(5000), '2026-12-01', null]] });
/** An approved variation order that changes the contract by `rm`; it is the day of its approval that counts. */
async function variation(docNo, rm, approvedOn) {
  const v = await tx((d) => M.createVo(d, person, docNo, {}));
  const read = await M.readVo(db, v.id, CO);
  const sections = M.normaliseSections([{ heading: 'VO', lines: [{ kind: 'ITEM', itemCode: 'RN-SERVICE', qty: 1, unitPriceSen: RM(rm) }] }], 'vo');
  const saved = await tx((d) => M.saveVo(d, person, v.id, { version: read.version, sections: sections.value }));
  const done = await tx((d) => M.applyVo(d, person, v.id, { version: saved.version }));
  await db.q(`update scm.reno_variation_orders set approved_at = $2::timestamptz where id = $1::uuid`, [v.id, `${approvedOn}T04:00:00Z`]);
  return done;
}
await variation(V, 1000, '2026-12-15');
await pay(V, '2026-12-04', RM(3500) + RM(950));
same('V: a variation order raises the next one, and its invoice is not dated before the order was approved', await listed(V), [[3, RM(4450), '2026-12-15', 'ready']]);
same('V: Issue on Self-check issues it in that person’s name', (await M.billPaidStages({ sql, sb: call().sb }, { actor: person, soDocNos: [V], person: true })).issued.map((i) => [i.seq, i.invoiceDate, i.notPosted]), [[3, '2026-12-15', null]]);
same('V: whose name it carries', (await billsOf(V)).map((b) => b.by_name), [M.SYSTEM_BILLER, M.SYSTEM_BILLER, 'Check Runner']);

/* ---------- a contract AutoCount had booked and collected ---------- */
const O = 'TC-SO-2608-907';
await contract(O, '2026-08-05', 'H-1-1', RM(15000), {
  input: { customerCode: '302-M950', advanceAccountCode: '481-V950' },
  before: async () => {
    await db.q(`insert into scm.so_autocount_received (so_doc_no, company_id, received_sen) values ($1, $2, $3)`, [O, CO, RM(1500)]);
    await db.q(`insert into scm.sales_invoices (invoice_number, debtor_name, debtor_code, total_sen, status, opening_balance, company_id, created_by) values ('I-2608-907', 'MR HASSAN', '302-M950', $1, 'SENT', true, $2, $3)`, [RM(13500), CO, STAFF]);
    const { id } = await one(`insert into scm.journal_entries (je_no, entry_date, source_type, source_doc_no, total_debit_sen, total_credit_sen, posted, company_id) values ('JE-2608-9004', '2026-08-31', 'OPENING', 'OPENING-H', $1, $1, true, $2) returning id`, [RM(15000), CO]);
    await db.q(`insert into scm.journal_entry_lines (journal_entry_id, line_no, account_code, debit_sen, credit_sen, company_id) values ($1, 1, '302-0000', $2, 0, $3), ($1, 2, '481-V950', 0, $2, $3)`, [id, RM(15000), CO]);
  },
});
same('O: what AutoCount collected pays the first one, dated the day the books changed over', await listed(O), [[1, RM(1500), '2026-11-17', 'ready']]);

/* ---------- the routes ---------- */
/** A call to the renovation routes by someone with these permissions, signed in already. */
async function as(permissions, method, path, body) {
  const { vars } = call();
  const app = new M.Hono();
  app.use('*', async (c, next) => { for (const [k, v] of Object.entries({ ...vars, houzsUser: { id: 1, name: 'Fiona', permissions } })) c.set(k, v); await next(); });
  app.route('/renovation', M.renovation);
  const res = await app.request(`/renovation${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }, env, { waitUntil() {}, passThroughOnException() {} });
  return [res.status, await res.json()];
}
const BILLS = ['scm.renovation.bill'];
const FINANCE = ['scm.payment_voucher.post', 'scm.renovation.bill', 'scm.renovation.terms', 'scm.renovation.vo.apply'];
const R = await contract('TC-SO-2612-910', '2026-12-01', 'F-6-6', RM(10000));
await signed(R, '2026-12-01');
same('hold: only someone who may bill the contract', [(await as([], 'PUT', `/sales-orders/${R}/bill-hold`, { hold: true }))[0], (await as(BILLS, 'PUT', `/sales-orders/${R}/bill-hold`, { hold: 'yes' }))[0]], [403, 400]);
same('hold: put on', await as(BILLS, 'PUT', `/sales-orders/${R}/bill-hold`, { hold: true }), [200, { ok: true, hold: true, invoices: [] }]);
await pay(R, '2026-12-02', RM(1000));
const { autoBill } = (await as(BILLS, 'GET', `/sales-orders/${R}/billing`))[1];
same('hold: the order’s page reads who held it and what waits', [autoBill.on, autoBill.held, autoBill.heldBy, autoBill.ready.map((r) => [r.seq, r.amountSen, r.invoiceDate])], [true, true, 'Fiona', [[1, RM(1000), '2026-12-02']]]);
const letGo = await as(BILLS, 'PUT', `/sales-orders/${R}/bill-hold`, { hold: false });
same('hold: taken off, the invoice is issued by whoever took it off, and named', [letGo[0], letGo[1].invoices.map((i) => [i.seq, i.invoiceNumber, i.notPosted]), (await billsOf(R)).map((b) => b.by_name)], [200, [[1, (await billsOf(R))[0].no, null]], ['Fiona']]);

/* RM 6,400 paid: 400 more than the second one. A variation order that lowers the contract makes it cover the third. */
await pay(R, '2026-12-06', RM(5400));
const line = await one(`select id::text as id from scm.mfg_sales_order_items where doc_no = $1 and item_code = 'RN-WARDROBE'`, [R]);
const edited = await as(FINANCE, 'POST', `/sales-orders/${R}/line-edits`, { edits: [{ soItemId: line.id, unitPriceSen: RM(6730) }] });
same('a line made cheaper: what the money now covers is invoiced by the system', [edited[0], (await billsOf(R)).map((b) => [b.seq, b.sen, b.by_name])],
  [200, [[1, RM(1000), 'Fiona'], [2, RM(3038), M.SYSTEM_BILLER], [3, RM(2355.5), M.SYSTEM_BILLER]]]);

const T = await contract('TC-SO-2612-911', '2026-12-01', 'G-7-7', RM(10000));
await signed(T, '2026-12-01');
await pay(T, '2026-12-03', RM(800));
const split = (...bps) => ({ afterPayment: true, instalments: bps.map((pctBp, i) => ({ seq: i + 1, label: `Stage ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'stage_start' })) });
same('a payment split changed: the first instalment is covered now', [(await as(FINANCE, 'PUT', `/sales-orders/${T}/instalments`, split(800, 5200, 3500, 500)))[0], (await billsOf(T)).map((b) => [b.seq, b.sen, b.day, b.by_name])], [200, [[1, RM(800), '2026-12-03', M.SYSTEM_BILLER]]]);

/* Self-check: the list, the switch and Issue on Self-check. */
same('Self-check is finance’s', [(await as(BILLS, 'GET', '/paid-stages'))[0], (await as(BILLS, 'PUT', '/paid-stages/auto', { on: false }))[0], (await as(BILLS, 'POST', '/paid-stages/run'))[0]], [403, 403, 403]);
same('the switch goes off', [await as(FINANCE, 'PUT', '/paid-stages/auto', { on: false }), (await as(FINANCE, 'GET', '/paid-stages'))[1].on], [[200, { ok: true, on: false }], false]);
await pay(T, '2026-12-07', RM(5200));
same('off: a change of terms invoices nothing', [(await as(FINANCE, 'POST', `/sales-orders/${T}/line-edits`, { edits: [], adds: [{ room: 'Kitchen', itemCode: 'RN-SERVICE', qty: 1, unitPriceSen: 0 }] }))[0], (await billsOf(T)).length], [200, 1]);
const waits = (await as(FINANCE, 'GET', '/paid-stages'))[1].stages;
same('the list has the ready ones and the ones that need a person', waits.map((s) => [s.soDocNo, s.projectName, s.seq, s.why]), [[O, 'VISTA H-1-1', 1, 'ready'], [H, 'VISTA B-2-2', 1, 'cancelled'], [T, 'VISTA G-7-7', 2, 'ready']]);
same('Issue on Self-check needs the right to bill', (await as(['scm.payment_voucher.post'], 'POST', '/paid-stages/run'))[0], 403);
same('Issue on Self-check issues the ready ones in that person’s name, with the switch off', (await as(FINANCE, 'POST', '/paid-stages/run'))[1].issued.map((i) => [i.soDocNo, i.seq, i.invoiceDate, i.notPosted]), [[O, 1, '2026-11-17', null], [T, 2, '2026-12-07', null]]);
same('and only the one a person must decide is left', (await as(FINANCE, 'GET', '/paid-stages'))[1].stages.map((s) => [s.soDocNo, s.why]), [[H, 'cancelled']]);
same('the switch goes on again', await as(FINANCE, 'PUT', '/paid-stages/auto', { on: true }), [200, { ok: true, on: true }]);

/* ---------- money paid ahead, recorded on the invoice before it ---------- */
/* The project limit and Renovation projects add up the same payments through PostgREST (scm/lib/credit-once): the limit what
   finance has confirmed, the page all that is recorded, as if it were. Each time a contract is read here, they are too. */
const apart = [];
let asked = 0;
/** What a contract's own page reads as received, and as waiting for finance. */
async function moneyOf(docNo) {
  const { receivedSen, waitingSen } = await M.billingView(db, docNo, CO);
  await db.q('begin');
  await db.q(`update scm.acc_official_receipts set status = 'FORMAL', channel_account_code = '310-0010' where status = 'DRAFT'`);
  const { receivedSen: recordedSen } = await M.billingView(db, docNo, CO);
  await db.q('rollback');
  const { project_id } = await one('select project_id from scm.mfg_sales_orders where doc_no = $1', [docNo]);
  const limit = await M.projectLimit(call().sb, CO, project_id);
  const row = (await M.renoProjectRows(call().sb, CO, '2026-12-29')).find((r) => r.soDocNo === docNo);
  asked += 1;
  if (limit.receivedSen !== receivedSen) apart.push(`${docNo}: the limit reads ${limit.receivedSen}, not ${receivedSen}`);
  if (row?.receivedSen !== recordedSen) apart.push(`${docNo}: Renovation projects reads ${row?.receivedSen}, not ${recordedSen}`);
  return [receivedSen, waitingSen];
}
const P = await contract('TC-SO-2612-912', '2026-12-01', 'P-1-1', RM(10000));
await signed(P, '2026-12-01');
/** Bill on the order's page, one instalment at the amount the page shows. */
async function billByHand(docNo, seq, invoiceDate) {
  const due = (await as(BILLS, 'GET', `/sales-orders/${docNo}/billing`))[1].instalments.find((i) => i.seq === seq);
  const res = await as(BILLS, 'POST', `/sales-orders/${docNo}/instalments/${due.id}/bill`, { invoiceDate, expectedAmountSen: due.amountSen });
  if (res[0] !== 201) throw new Error(`${docNo}: ${JSON.stringify(res)}`);
  return (await billsOf(docNo)).find((b) => b.seq === seq);
}
/** Its first instalment, RM 1,000. */
const billFirst = (docNo) => billByHand(docNo, 1, '2026-12-02');
const aheadOfIt = await payInvoice(await billFirst(P), '2026-12-05', RM(6000));
same('P: RM 6,000 on a RM 1,000 invoice pays the second one too, and nothing after it', await confirmAndBill(aheadOfIt), { on: true, issued: [[2, RM(5000), '2026-12-05', null]] });
same('P: the second invoice took the RM 5,000 left over', [(await billsOf(P)).map((b) => [b.paid_sen, b.status]), (await db.q(`select source_type, amount_sen from scm.customer_credits order by created_at`)).map((r) => [r.source_type, r.amount_sen])],
  [[[RM(6000), 'PAID'], [RM(5000), 'PAID']], [['OVERPAY', RM(5000)], ['APPLIED_TO_SI', -RM(5000)]]]);
same('P: it is received once', await moneyOf(P), [RM(6000), 0]);
same('P: the third waits for its own money, and is dated the day that came', [await listed(P), await confirmAndBill(await pay(P, '2026-12-20', RM(3500), 'DRAFT'))], [[], { on: true, issued: [[3, RM(3500), '2026-12-20', null]] }]);

/* ---------- credit with no confirmed money behind it ---------- */
const C = await contract('TC-SO-2612-916', '2026-12-01', 'C-1-1', RM(10000));
await signed(C, '2026-12-01');
const wrongOne = await billFirst(C);
const notYet = await payInvoice(wrongOne, '2026-12-03', RM(1000));
await cancelInvoice(wrongOne);
const billedAgain = await billFirst(C);
same('C: an invoice cancelled before finance confirmed its payment: the one billed again takes the credit, which still waits', [billedAgain.no !== wrongOne.no, billedAgain.status, await moneyOf(C)], [true, 'PAID', [0, RM(1000)]]);
same('C: so RM 5,000 more does not pay the second one', await confirmAndBill(await pay(C, '2026-12-08', RM(5000), 'DRAFT')), { on: true, issued: [] });
same('C: it does once that payment is confirmed', [await confirmAndBill(notYet), await moneyOf(C)], [{ on: true, issued: [[2, RM(5000), '2026-12-08', null]] }, [RM(6000), 0]]);
/* Two invoices hold credit: the second what was paid ahead and confirmed, the third what a cancelled one was paid and finance has not confirmed. */
const E = await contract('TC-SO-2612-918', '2026-12-01', 'E-1-1', RM(10000));
await signed(E, '2026-12-01');
await confirmAndBill(await payInvoice(await billFirst(E), '2026-12-05', RM(6000)));
const third = await billByHand(E, 3, '2026-12-10');
const notYetThird = await payInvoice(third, '2026-12-11', RM(3500));
await cancelInvoice(third);
same('E: cancelled, what was paid ahead and confirmed still counts', await moneyOf(E), [RM(6000), 0]);
same('E: billed again on credit nobody confirmed: only that waits', [(await billByHand(E, 3, '2026-12-12')).status, await moneyOf(E)], ['PAID', [RM(6000), RM(3500)]]);
same('E: that payment confirmed, all of it counts', [await confirmAndBill(notYetThird), await moneyOf(E)], [{ on: true, issued: [] }, [RM(9500), 0]]);
/* RM 500, the last instalment, back from another order that was cancelled: not money paid on this contract. */
await M.addCustomerCredit(call().sb, { debtorCode: (await one(`select debtor_code from scm.mfg_sales_orders where doc_no = $1`, [P])).debtor_code, amountSen: RM(500), sourceType: 'SO_CANCEL_REFUND', sourceDocNo: 'TC-SO-2611-999', companyId: CO });
same('P: money back from another, cancelled order is not received on this one', [await moneyOf(P), await M.billPaidOnContract(call().c, sql, P)], [[RM(9500), 0], []]);
const D = await contract('TC-SO-2612-917', '2026-12-01', 'D-1-1', RM(10000));
await signed(D, '2026-12-01');
const paidAhead = await billFirst(D);
same('D: paid ahead, the second one is issued', (await confirmAndBill(await payInvoice(paidAhead, '2026-12-05', RM(6000)))).issued.map(([seq]) => seq), [2]);
await db.q(`delete from scm.sales_invoice_payments where sales_invoice_id = $1::uuid`, [paidAhead.id]);
await paidNow(paidAhead.id);
same('D: that payment deleted, the credit the second one took is no money received', [(await billsOf(D)).map((b) => b.paid_sen), await moneyOf(D)], [[0, RM(5000)], [0, RM(5000)]]);
/* Two contracts of one customer: what the first was paid past its invoice pays an invoice of the other. */
const [F, G] = [await contract('TC-SO-2612-919', '2026-12-01', 'F-1-1', RM(10000)), await contract('TC-SO-2612-920', '2026-12-01', 'G-1-1', RM(10000))];
await db.q(`update scm.mfg_sales_orders set debtor_code = (select debtor_code from scm.mfg_sales_orders where doc_no = $1) where doc_no = $2`, [F, G]);
for (const docNo of [F, G]) await signed(docNo, '2026-12-01');
const past = await payInvoice(await billFirst(F), '2026-12-05', RM(6000));
same('F: paid ahead on one contract and not confirmed, the other contract’s invoice takes it: received on neither', [(await billFirst(G)).status, await moneyOf(F), await moneyOf(G)], ['PAID', [0, RM(6000)], [0, RM(1000)]]);
same('F: confirmed, it counts once, on the contract it went to', [(await confirmAndBill(past)).issued, await moneyOf(F), await moneyOf(G)], [[], [RM(5000), 0], [RM(1000), 0]]);
await M.addCustomerCredit(call().sb, { debtorCode: (await one('select debtor_code from scm.mfg_sales_orders where doc_no = $1', [F])).debtor_code, amountSen: -RM(4000), sourceType: 'CUSTOMER_REFUND', sourceDocNo: 'TC-PV-2612-901', companyId: CO });
same('F: the RM 4,000 left over is paid back: no longer received', [await moneyOf(F), await moneyOf(G)], [[RM(1000), 0], [RM(1000), 0]]);
check(`the project limit and Renovation projects read what the contract’s own page does, all ${asked} times`, asked > 12 && apart.length === 0, apart.join(' | '));

/* ---------- which invoice each receipt names ---------- */
const Q = await contract('TC-SO-2612-913', '2026-12-01', 'Q-1-1', RM(10000));
await signed(Q, '2026-12-01');
const [q1, q2] = [await pay(Q, '2026-12-02', RM(1000), 'DRAFT'), await pay(Q, '2026-12-09', RM(5000), 'DRAFT')];
same('Q: two receipts confirmed together', await confirmAndBill(q1, q2), { on: true, issued: [[1, RM(1000), '2026-12-02', null], [2, RM(5000), '2026-12-09', null]] });
same('Q: each names the invoice it paid', [await invoiceOn(q1), await invoiceOn(q2)], (await billsOf(Q)).map((b) => b.no));

/* ---------- an invoice whose journal was refused ---------- */
const K = await contract('TC-SO-2612-914', '2026-12-01', 'K-1-1', RM(10000));
await signed(K, '2026-12-01');
const income = (active) => db.q(`update scm.accounts set is_active = $2 where company_id = $1 and account_code = '501-9001'`, [CO, active]);
await income(false);
const refusedOne = await confirmAndBill(await pay(K, '2026-12-02', RM(1000), 'DRAFT'));
await income(true);
same('K: it is issued, and says why it is not in the books', refusedOne.issued.map(([seq, , , why]) => [seq, /501-9001/.test(why)]), [[1, true]]);
same('K: the next confirm issues nothing ahead of it', await confirmAndBill(await pay(K, '2026-12-08', RM(5000), 'DRAFT')), { on: true, issued: [] });
const [unposted] = await billsOf(K);
same('K: the next one is listed, naming the invoice to book first', (await M.listPaidStages(db, CO)).filter((r) => r.soDocNo === K).map((r) => [r.seq, r.why, r.docNo]), [[2, 'not_posted', unposted.no]]);
same('K: Issue on Self-check says so too', (await M.billPaidStages({ sql, sb: call().sb }, { actor: person, soDocNos: [K], person: true })).left.map((l) => l.reason), [`${unposted.no} is not in the books yet. Press Book beside it on Self-check first.`]);
same('K: booked, the next one is ready', [(await M.postSiRevenue(call().sb, unposted.no)).status, await listed(K)], ['posted', [[2, RM(5000), '2026-12-08', 'ready']]]);
same('K: and goes out with the next look', (await M.billPaidOnContract(call().c, sql, K)).map((i) => [i.seq, i.invoiceDate, i.notPosted]), [[2, '2026-12-08', null]]);

/* ---------- two people confirm at once ---------- */
const B = await contract('TC-SO-2612-915', '2026-12-01', 'W-1-1', RM(10000));
await signed(B, '2026-12-01');
const [b1, b2] = [await pay(B, '2026-12-02', RM(1000), 'DRAFT'), await pay(B, '2026-12-08', RM(5000), 'DRAFT')];
let theOther = null;
meanwhile = async () => { theOther = await confirmAndBill(b2); };
const theFirst = await confirmAndBill(b1);
same('B: while the first invoice is on its way into the books, the other confirm issues none ahead of it', theOther, { on: true, issued: [] });
same('B: the first one goes on, and issues what the other completed', theFirst, { on: true, issued: [[1, RM(1000), '2026-12-02', null], [2, RM(5000), '2026-12-08', null]] });

/* ---------- nothing twice, nothing half done ---------- */
await pay(O, '2026-12-11', RM(7500 + 5250));
const both = await Promise.all([1, 2].map(() => M.billPaidOnContract(call().c, M.sqlFor(env), O)));
same('two requests at once invoice each instalment once', [both.flat().map((i) => i.seq).sort(), (await billsOf(O)).map((b) => [b.seq, b.day])], [[2, 3], [[1, '2026-11-17'], [2, '2026-12-11'], [3, '2026-12-11']]]);
const N = await contract('TC-SO-2612-905', '2026-12-01', 'E-5-5', RM(5000));
await signed(N, '2026-12-01');
await db.q(`update scm.reno_so_contracts set advance_account_code = null where so_doc_no = $1`, [N]);
same('a contract with no advance account is left, and said so', [await confirmAndBill(await pay(N, '2026-12-02', RM(500), 'DRAFT')), await listed(N)], [{ on: true, issued: [] }, [[1, RM(500), '2026-12-02', 'no_account']]]);
const run = await M.billPaidStages({ sql, sb: call().sb }, { actor: person, soDocNos: [A, V, 'TC-SO-0000-000'], startWithinMs: -1 });
same('out of time: nothing is started, and what is left is said', [run.issued, run.left.map((l) => l.noTime)], [[], [true, true, true]]);
same('a contract that cannot be read does not stop the others', (await M.billPaidStages({ sql, sb: call().sb }, { actor: person, soDocNos: ['TC-SO-0000-000', A] })).left.map((l) => l.soDocNo), ['TC-SO-0000-000']);
check('every journal balances', tables.journal_entries.every((e) => tables.journal_entry_lines.filter((l) => String(l.journal_entry_id) === String(e.id)).reduce((s, l) => s + Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0), 0) === 0));

/* ---------- payment terms changed on a signed order ---------- */
const SIGNED_TERMS = ['scm.renovation.terms_signed', 'scm.so.view_all'];
const termsOrder = await contract('TC-SO-2612-930', '2026-12-01', 'P-2-2', RM(40000));
await signed(termsOrder, '2026-12-01');
await confirmAndBill(await pay(termsOrder, '2026-12-02', RM(4000), 'DRAFT'));
const changeTerms = (permissions, amounts, docNo = termsOrder, description = 'On site start') => as(permissions, 'PUT', `/sales-orders/${docNo}/payment-terms`,
  { payments: Object.entries(amounts).map(([seq, rm]) => ({ seq: Number(seq), amountSen: RM(rm), description })) });
const termsOf = async (docNo) => (await M.billingView(db, docNo, CO)).instalments.map((i) => i.bill?.amountSen ?? i.amountSen);
const pctOf = async (docNo) => (await db.q('select pct_bp from scm.reno_doc_instalments where so_doc_no = $1 order by seq', [docNo])).map((r) => r.pct_bp);
const agreedRm = { 2: 18000.5, 3: 13999.5, 4: 4000 };
const rowsBefore = await db.q('select id, seq, pct_bp from scm.reno_doc_instalments where so_doc_no = $1 order by seq', [termsOrder]);
same('Terms: only the tick opens it, not the other payment terms powers', [(await changeTerms([], agreedRm))[0], (await changeTerms([...FINANCE, 'scm.renovation.quote', 'scm.so.view_all'], agreedRm))[0]], [403, 403]);
same('Terms: short of the order total is refused, and so is the invoiced payment', [(await changeTerms(SIGNED_TERMS, { 2: 18000, 3: 13000, 4: 4000 }))[0], (await changeTerms(SIGNED_TERMS, { 1: 4000, 2: 18000, 3: 14000, 4: 4000 }))[0], (await changeTerms(SIGNED_TERMS, { 2: -1, 3: 32001, 4: 4000 }))[0] >= 400], [422, 409, true]);
same('Terms: refused, nothing moved', [await termsOf(termsOrder), await pctOf(termsOrder)], [[RM(4000), RM(20000), RM(14000), RM(2000)], [1000, 5000, 3500, 500]]);
same('Terms: saved', (await changeTerms(SIGNED_TERMS, agreedRm))[0], 200);
same('Terms: each payment is the RM agreed', await termsOf(termsOrder), [RM(4000), RM(18000.5), RM(13999.5), RM(4000)]);
same('Terms: the percentages follow and add up', [(await pctOf(termsOrder)).reduce((s, bp) => s + bp, 0), (await pctOf(termsOrder))[0]], [10000, 1000]);
same('Terms: the same rows, so the invoice keeps its payment', (await db.q('select id from scm.reno_doc_instalments where so_doc_no = $1 order by seq', [termsOrder])).map((r) => r.id), rowsBefore.map((r) => r.id));
check('Terms: History says who changed what', (await db.q(`select actor_name_snapshot as who, field_changes::text as changes from scm.mfg_so_audit_log where so_doc_no = $1 and note ilike 'Payment terms changed%'`, [termsOrder])).some((r) => r.who === 'Fiona' && /20,000\.00/.test(r.changes) && /18,000\.50/.test(r.changes)));
same('Terms: Renovation projects reads the same next payment', (await M.renoProjectRows(call().sb, CO, '2026-12-30')).find((r) => r.soDocNo === termsOrder)?.nextInstalment?.amountSen ?? null, RM(18000.5));
await variation(termsOrder, 1000, '2026-12-15');
same('Terms: a later variation order lands on the last payment', await termsOf(termsOrder), [RM(4000), RM(18000.5), RM(13999.5), RM(5000)]);
same('Terms: once paid, the invoice is the RM agreed', (await confirmAndBill(await pay(termsOrder, '2026-12-16', RM(18000.5), 'DRAFT'))).issued.map(([seq, sen]) => [seq, sen]), [[2, RM(18000.5)]]);
await confirmAndBill(await pay(termsOrder, '2026-12-17', RM(18999.5), 'DRAFT'));
same('Terms: with every payment invoiced it is locked', [(await billsOf(termsOrder)).map((b) => b.sen), (await changeTerms(SIGNED_TERMS, { 4: 5000 }))[0]], [[RM(4000), RM(18000.5), RM(13999.5), RM(5000)], 409]);
const carriedOrder = await contract('TC-SO-2612-931', '2026-12-01', 'P-3-3', RM(10000));
await db.q(`update scm.reno_so_contracts set billed_before_golive_sen = $2, golive_contract_sen = $3 where so_doc_no = $1`, [carriedOrder, RM(1000), RM(10000)]);
await tx((d) => M.setBillHold(d, person, carriedOrder, true));
same('Terms, carried order: what AutoCount invoiced stays, the later payments change', [(await changeTerms(SIGNED_TERMS, { 2: 4500, 3: 4000, 4: 500 }, carriedOrder))[0], (await M.billingView(db, carriedOrder, CO)).instalments.map((i) => [i.billedBeforeGoLive, i.beforeGoLiveSen, i.amountSen])],
  [200, [[true, RM(1000), 0], [false, 0, RM(4500)], [false, 0, RM(4000)], [false, 0, RM(500)]]]);
await db.q(`update scm.mfg_sales_orders set status = 'CLOSED' where doc_no = $1`, [carriedOrder]);
same('Terms, carried order: a closed order can be corrected too', await changeTerms(SIGNED_TERMS, { 2: 5000, 3: 3500, 4: 500 }, carriedOrder), [200, { soDocNo: carriedOrder, instalments: 4 }]);
await db.q(`update scm.mfg_sales_orders set status = 'CANCELLED' where doc_no = $1`, [carriedOrder]);
same('Terms, carried order: a cancelled one cannot', (await changeTerms(SIGNED_TERMS, { 2: 5000, 3: 3500, 4: 500 }, carriedOrder))[0] >= 400, true);

/* ---------- the code before its migration ---------- */
const reversal = readFileSync(join(root, 'migrations-pg/0572_reno_auto_bill.sql'), 'utf8').split('\n').filter((l) => l.startsWith('-- REVERSAL') || l.startsWith('--   alter table')).join(' ').replace(/--/g, ' ').replace(/^.*?:/, '');
await pg.exec(`set search_path = scm, public, extensions; ${reversal}`);
same('the migration comes off as its header says', (await db.q(`select column_name from information_schema.columns where table_schema = 'scm' and column_name in ('reno_auto_bill', 'bill_hold', 'bill_hold_by', 'bill_hold_at')`)).length, 0);
same('without it the system invoices nothing, and the list still reads', [await M.autoBillOn(db, CO), (await listed(N)).length, (await M.autoBillState(db, CO, await M.billingView(db, H, CO))).held], [false, 1, false]);

console.log(`\n${passes} passed, ${fails} failed`);
await sql.end();
await server.stop();
process.exit(fails ? 1 : 0);
