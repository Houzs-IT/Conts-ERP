// Package D (PS YGRR) from November 2026 (finance, 9 Dec 2026): the guarantee carries on from finance's own trackers
// (grr_history, 0457), a split pair works one guarantee out on both halves (grr_units: C-12-10, C-30-10), and a unit
// can have its own guarantee year (D-26-13 from 1 Sep 2026). Also runs data fix 0458's SQL on this check's own rows:
// the October statement takes finance's share and top-up, once.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55442/postgres API_BASE=http://localhost:8788 node scripts/api-checks/grr-trackers.mjs
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const now = new Date().toISOString();

// The check's own owner, building and four units, all PS YGRR at 75%, RM 12,000.00 a year (RM 1,000.00 a month):
//   SA  from 1 Jun 2026, its tracker in grr_history (RM 5,000.00 received to October)
//   PA + PB  a split pair from 1 Oct 2026, one guarantee (RM 24,000.00 a year), RM 1,500.00 received in October
//   DX  contract from 1 Jul 2026, its guarantee year from 1 Sep 2026 (grr_units.year_starts_on)
const OWNER = 'grt-owner', PROP = 'grt-prop', SA = 'grt-sa', PA = 'grt-pa', PB = 'grt-pb', DX = 'grt-dx', PAIR = 'grt-pair';
const UNITS = [[SA, 'G-01', '2026-06-01'], [PA, 'G-02 (A)', '2026-10-01'], [PB, 'G-02 (B)', '2026-10-01'], [DX, 'G-03', '2026-07-01']];
const dropAll = async () => {
  const ofOwner = 'SELECT id FROM units WHERE owner_id = $1';
  await db(`DELETE FROM grr_history WHERE grr_key IN ($1, $2, $3)`, SA, PAIR, DX);
  await db(`DELETE FROM grr_units WHERE unit_id IN (${ofOwner})`, OWNER);
  await db(`DELETE FROM payouts WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM statement_lines WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, OWNER);
  await db(`DELETE FROM statement_units WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, OWNER);
  await db(`DELETE FROM owner_statements WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM owner_adjustments WHERE owner_id = $1`, OWNER);
  for (const table of ['owner_report_locks', 'expenses', 'reservations']) await db(`DELETE FROM ${table} WHERE unit_id IN (${ofOwner})`, OWNER);
  await db(`UPDATE units SET contract_id = NULL WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM owner_contracts WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM units WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM properties WHERE id = $1`, PROP);
  await db(`DELETE FROM owners WHERE id = $1`, OWNER);
};
await dropAll();
await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, 'GRR Check Owner', 'grr-check-owner@example.invalid', $2, $2)`, OWNER, now);
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'GRR Court', 'Check', 'Check', 'Check', $2, $2)`, PROP, now);
for (const [id, number, starts] of UNITS) {
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, 0, $5, $5)`, id, PROP, OWNER, number, now);
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, revenue_model, model, management_fee_pct, minimum_guarantee_annual, starts_on, ends_on, created_at, misc_charges)
    VALUES ($1, $2, $3, 'management_yearly_guarantee', 'management', 25, 1200000, $4, '2028-12-31', $5, 0)`, `${id}-c`, OWNER, id, starts, now);
  await db('UPDATE units SET contract_id = $1 WHERE id = $2', `${id}-c`, id);
}
// SA earns RM 1,000.00 in October: share 750.00, operator 250.00.
await db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
  VALUES ('grt-s1', $1, 'direct', 'grt-s1', 'checked_out', '2026-10-03', '2026-10-06', 100000, 0, 100000, $2, $2)`, SA, now);

const generate = month => call('POST', '/api/statements/generate', { period: month, ownerIds: [OWNER] });
const statementOf = async month => (await db(`SELECT * FROM owner_statements WHERE owner_id = $1 AND period_start = $2`, OWNER, `${month}-01`))[0];
const unitsOf = async id => Object.fromEntries((await db(`SELECT * FROM statement_units WHERE statement_id = $1`, id)).map(u => [u.unit_id, u]));

let r = await generate('2026-10');
const oct = await statementOf('2026-10');
check('the October draft is made', r.status < 300 && !!oct, r.text);
if (!oct) done();
let su = (await unitsOf(oct.id))[SA];
check('SA October: share 750.00, operator 250.00, no top-up (before the monthly rule)', su?.payout_before_adjustments === 75000 && su?.operator_share === 25000 && !su?.top_up, JSON.stringify(su));
await db(`UPDATE owner_statements SET state = 'finalised', finalised_at = $2 WHERE id = $1`, oct.id, now);
// October as generated, to compare with after the undo.
const snapshot = async id => JSON.stringify({
  s: (await db(`SELECT gross_booking_value, management_fee, expenses_total, adjustments_total, net_payout, state FROM owner_statements WHERE id = $1`, id))[0],
  u: await db(`SELECT unit_id, operator_share, top_up, guarantee, payout_before_adjustments, net_payout FROM statement_units WHERE statement_id = $1 ORDER BY unit_id`, id),
  l: await db(`SELECT id, line_type, category, amount, sort_order FROM statement_lines WHERE statement_id = $1 ORDER BY sort_order`, id),
});
const octAsGenerated = await snapshot(oct.id);

// Data fix 0458 on this check's rows: its own SQL with its lists swapped for these.
const fix0458 = readFileSync(new URL('../../docs/data-fixes/2026-12-09-0458-package-d-trackers-october.sql', import.meta.url), 'utf8');
const lists = {
  grr: [[PA, PAIR, null, 'check pair'], [PB, PAIR, null, 'check pair'], [DX, DX, '2026-09-01', 'check year']],
  hist: [[SA, '2026-06', 0, 100000], [SA, '2026-07', 0, 100000], [SA, '2026-08', 0, 100000], [SA, '2026-09', 0, 100000], [SA, '2026-10', 75000, 100000], [PAIR, '2026-10', 0, 150000]],
  fix: [[oct.id, SA, 75000, 25000, -1, 50000, 500000, 'GRR top-up (check)']],
};
const lit = v => (v === null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
let sql = fix0458;
for (const [name, rows] of Object.entries(lists)) {
  const re = new RegExp(`(  ${name} constant text\\[\\]\\[\\] := array\\[\\n)[\\s\\S]*?(\\n  \\];)`);
  check(`0458 has its ${name} list`, re.test(sql));
  sql = sql.replace(re, (_, a, b) => a + rows.map(x => `    [${x.map(lit).join(', ')}]`).join(',\n') + b);
}
const runSql = async text => {
  const notes = [];
  const c = postgres(DB_URL, { max: 1, onnotice: n => notes.push(n.message), connection: { search_path: 'pos' } });
  try { await c.begin(tx => tx.unsafe(text)); return { ok: true, notes }; } catch (e) { return { ok: false, notes, error: String(e.message) }; } finally { await c.end({ timeout: 5 }); }
};
const run0458 = () => runSql(sql);
let x = await run0458();
check('0458 runs', x.ok, x.error);
su = (await unitsOf(oct.id))[SA];
check("0458: SA October as finance's: share 749.99, top-up 500.00, payout before O2 1,249.99", su?.payout_before_adjustments === 124999 && su?.top_up === 50000 && su?.operator_share === 25001 && su?.net_payout === 124999 && su?.guarantee === 500000, JSON.stringify(su));
const lines = await db(`SELECT line_type, category, amount, sort_order FROM statement_lines WHERE statement_id = $1 AND unit_id = $2 ORDER BY sort_order`, oct.id, SA);
const fee = lines.find(l => l.line_type === 'management_fee'), top = lines.find(l => l.category === 'guarantee_top_up');
check('0458: the operator line takes the sen, the top-up line follows it', fee?.amount === -25001 && top?.amount === 50000 && top.sort_order === fee.sort_order + 1, JSON.stringify(lines));
const oct2 = await statementOf('2026-10');
check("0458: the statement's totals follow its lines", oct2.net_payout === 124999 && oct2.management_fee === 25001 && oct2.adjustments_total === 50000 && oct2.state === 'finalised', JSON.stringify(oct2));
check('0458: one history line', (await db(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND actor_label = 'Data fix 0458'`, oct.id))[0].n === 1);
check('0458: grr_units and grr_history stored', (await db(`SELECT count(*)::int AS n FROM grr_units WHERE unit_id IN ($1, $2, $3)`, PA, PB, DX))[0].n === 3
  && (await db(`SELECT count(*)::int AS n FROM grr_history WHERE grr_key IN ($1, $2)`, SA, PAIR))[0].n === 6);
x = await run0458();
check('0458 run again changes nothing', x.ok && x.notes.some(n => /at their new figures already/.test(n)) && (await statementOf('2026-10')).net_payout === 124999
  && (await db(`SELECT count(*)::int AS n FROM statement_lines WHERE statement_id = $1`, oct.id))[0].n === lines.length, JSON.stringify(x));

// November: the monthly rule, carrying on from the trackers.
r = await generate('2026-11');
const nov = await statementOf('2026-11');
check('the November draft is made', r.status < 300 && !!nov, r.text);
if (!nov) done();
const n = await unitsOf(nov.id);
check('SA: earned RM 6,000.00 to November, RM 5,000.00 received by the tracker: tops up RM 1,000.00', n[SA]?.top_up === 100000, JSON.stringify(n[SA]));
check('the pair: earned RM 4,000.00 on A + B, RM 1,500.00 received: the top-up RM 2,500.00 is on A', n[PA]?.top_up === 250000 && !n[PB]?.top_up, `${n[PA]?.top_up} ${n[PB]?.top_up}`);
check("DX: its guarantee year from 1 Sep 2026, so RM 3,000.00 earned to November (not RM 5,000.00 from the contract's 1 Jul)", n[DX]?.top_up === 300000, JSON.stringify(n[DX]));

r = await call('GET', `/api/statements/${nov.id}/report`);
const rep = Object.fromEntries((r.json?.data?.units ?? []).map(u => [u.unitId, u]));
// Received to date is before this month's top-up, as finance's page 1 (D-49-03A: 16,582.00): RM 1,500.00 + both shares (0).
check('the report: one tracker for the pair, on A, for A + B (earned 4,000.00, received 1,500.00, top-up 2,500.00)', rep[PA]?.grr?.cumulative === 400000 && rep[PA]?.grr?.receivedToDate === 150000
  && rep[PA]?.grr?.rows?.find(x => x.month === '2026-11')?.subsidy === 250000, JSON.stringify(rep[PA]?.grr && { ...rep[PA].grr, rows: undefined }));
// Finance's C-12-10 (A+B): the pair is one unit on the owner's report, both halves added together, named A+B.
const pairUnit = rep[PA];
check('the report: the pair is one unit, A+B, B not apart', !rep[PB] && JSON.stringify(pairUnit?.unitIds) === JSON.stringify([PA, PB])
  && (pairUnit?.code ?? "").endsWith("(A+B)") && (pairUnit?.grr?.refNo ?? "").startsWith("PD26-") && (pairUnit?.grr?.refNo ?? "").endsWith("(A+B)") && pairUnit?.topUp === 250000
  && pairUnit?.payoutBeforeAdjustments === Number(n[PA]?.payout_before_adjustments) + Number(n[PB]?.payout_before_adjustments ?? 0),
  JSON.stringify(pairUnit && { ids: pairUnit.unitIds, code: pairUnit.code, ref: pairUnit.grr?.refNo, topUp: pairUnit.topUp, payout: pairUnit.payoutBeforeAdjustments }));
r = await call('GET', `/api/statements/${nov.id}/report?unit=${PB}`);
check("the report for B alone is the pair's", r.status === 200 && r.json?.data?.units?.length === 1 && r.json.data.units[0].unitId === PA && r.json.data.units[0].unitIds?.includes(PB), r.text?.slice(0, 300));
check("the report: DX's tracker runs Sep 2026 to Aug 2027", rep[DX]?.grr?.fromMonth === '2026-09' && rep[DX]?.grr?.toMonth === '2027-08', JSON.stringify(rep[DX]?.grr && { ...rep[DX].grr, rows: undefined }));
check("the report: SA's tracker keeps the tracker's months", rep[SA]?.grr?.rows?.find(x => x.month === '2026-10')?.owner === 500000, JSON.stringify(rep[SA]?.grr?.rows?.slice(0, 6)));

// The undo (docs/data-fixes/2026-12-09-0458-undo.sql): October exactly as generated, the trackers gone, once.
const undo = readFileSync(new URL('../../docs/data-fixes/2026-12-09-0458-undo.sql', import.meta.url), 'utf8');
x = await runSql(undo);
check('the 0458 undo runs', x.ok, x.error);
const afterUndo = await snapshot(oct.id);
check('the undo: the October statement is exactly as generated (units, lines, totals, still final)', afterUndo === octAsGenerated, afterUndo + ' vs ' + octAsGenerated);
check('the undo: grr_history and grr_units emptied', (await db(`SELECT (SELECT count(*) FROM grr_history) + (SELECT count(*) FROM grr_units) AS n`))[0].n == 0);
check('the undo: one history line', (await db(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND actor_label = 'Data fix 0458 undone'`, oct.id))[0].n === 1);
x = await runSql(undo);
check('the undo run again changes nothing', x.ok && (await snapshot(oct.id)) === octAsGenerated
  && (await db(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND actor_label = 'Data fix 0458 undone'`, oct.id))[0].n === 1, x.error);

// Data fix 0460 (October's renovation deductions) on SA's October: an O2 charge held by the final statement, once.
let sql60 = readFileSync(new URL('../../docs/data-fixes/2026-12-09-0460-october-renovation-o2.sql', import.meta.url), 'utf8');
const re60 = /(  fix constant text\[\]\[\] := array\[\r?\n)[\s\S]*?(\r?\n  \];)/;
check('0460 has its fix list', re60.test(sql60));
sql60 = sql60.replace(re60, (_, a, b) => a + `    [${[oct.id, SA, OWNER, 'grt', '-10000', '75000'].map(lit).join(', ')}]` + b);
x = await runSql(sql60);
check('0460 runs', x.ok, x.error);
su = (await unitsOf(oct.id))[SA];
const o2 = await db(`SELECT l.amount, l.category, l.description, a.state, a.statement_id FROM statement_lines l JOIN owner_adjustments a ON a.id = l.adjustment_id WHERE l.statement_id = $1 AND l.unit_id = $2`, oct.id, SA);
const oct3 = await statementOf('2026-10');
check('0460: SA October takes RENOVATION BALANCE DEDUCTION -100.00 after O2: net 650.00, the statement still final and held by it',
  su?.net_payout === 65000 && su?.payout_before_adjustments === 75000 && o2.length === 1 && o2[0].amount === -10000 && o2[0].category === 'owner_charge'
  && o2[0].state === 'open' && o2[0].statement_id === oct.id && oct3.net_payout === 65000 && oct3.state === 'finalised', JSON.stringify({ su, o2, oct3 }));
r = await call('GET', `/api/statements/${oct.id}/report?unit=${SA}`);
check("0460: the report's O2 shows it", r.json?.data?.units?.[0]?.adjustments?.some(a => a.amount === -10000 && a.description === 'RENOVATION BALANCE DEDUCTION') && r.json.data.units[0].netPayout === 65000, r.text?.slice(0, 300));
x = await runSql(sql60);
check('0460 run again changes nothing', x.ok && (await unitsOf(oct.id))[SA]?.net_payout === 65000
  && (await db(`SELECT count(*)::int AS n FROM owner_adjustments WHERE id = 'adj-0460-grt-oct'`))[0].n === 1, x.error);
r = await generate('2026-11');
check("0460: November does not take October's charge again", !(await db(`SELECT 1 FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id WHERE s.period_start = '2026-11-01' AND l.adjustment_id = 'adj-0460-grt-oct'`)).length, r.text?.slice(0, 200));

// Finance's own reports as the report's figures (owner_report_figures, 0462): SA's October as finance printed it.
const fig = (unit, month, kind, data) => db(`INSERT INTO owner_report_figures (unit_id, month, kind, data, source, created_at) VALUES ($1, $2, $3, $4::jsonb, 'check', $5)`, unit, month, kind, JSON.stringify(data), now);
await fig(SA, '2026-03', 'year', { gross: 123456, deductions: 2345, operator: 30278, net: 90833 });
await fig(SA, '2026-10', 'year', { gross: 210000, deductions: 10000, operator: 50000, net: 150000 });
await fig(SA, '2026-10', 'page1', { code: 'FIN-G01', refNo: '2610-FIN-G01', nights: 9, occupancy: 0.1452, gross: 210000, deductionsTotal: 10000, net: 200000, operatorPct: 25,
  operatorShare: 50000, guarantee: 0, topUp: 0, payoutBeforeAdjustments: 150000, netPayout: 140000, adjustments: [{ description: 'WATER SEPT 26 (A)', amount: -10000 }],
  deductions: [{ key: 'cleaning_basic', quantity: 2, price: 5000, amount: 10000 }], yearTotal: { gross: 333457, deductions: 12345, operator: 80278, net: 240834 } });
await fig(SA, '2026-10', 'grr', { fromMonth: '2026-10', toMonth: '2027-09', refNo: 'PD26-FIN-G01', cumulative: 200000, receivedToDate: 150000,
  rows: [{ month: '2026-10', monthlyRental: 150000, grrMonthly: 200000, lastTotal: null, beforeGrr: 150000, owner: 150000, subsidy: null }] });
r = await call('GET', `/api/statements/${oct.id}/report?unit=${SA}`);
let fu = r.json?.data?.units?.[0];
check("figures: October's page 1 is finance's (name, nights, income, cleaning, O2, payout)", fu?.code === 'FIN-G01' && fu.refNo === '2610-FIN-G01' && fu.nights === 9 && fu.gross === 210000
  && fu.deductions.find(d => d.key === 'cleaning_basic')?.quantity === 2 && fu.deductions.find(d => d.key === 'electricity')?.amount === 0
  && fu.adjustments.length === 1 && fu.adjustments[0].description === 'WATER SEPT 26 (A)' && fu.netPayout === 140000 && fu.payoutBeforeAdjustments === 150000, r.text?.slice(0, 400));
check("figures: page 2's months and TOTAL are finance's", fu?.year.find(y => y.month === '2026-03')?.gross === 123456 && fu.year.find(y => y.month === '2026-10')?.net === 150000
  && fu.yearTotal.net === 240834 && fu.yearTotal.gross === 333457, JSON.stringify(fu?.year?.slice(0, 10)));
check("figures: page 3 is finance's tracker", fu?.grr?.refNo === 'PD26-FIN-G01' && fu.grr.cumulative === 200000 && fu.grr.rows.length === 1 && fu.grr.rows[0].owner === 150000, JSON.stringify(fu?.grr));
r = await call('GET', `/api/statements/${nov.id}/report?unit=${SA}`);
fu = r.json?.data?.units?.[0];
check("figures: November's page 2 keeps finance's October and March; its own page 1 and TOTAL", fu?.year.find(y => y.month === '2026-10')?.gross === 210000 && fu.year.find(y => y.month === '2026-03')?.net === 90833
  && fu.code !== 'FIN-G01' && fu.yearTotal.net === fu.year.reduce((n, y) => n + (y.net ?? 0), 0), JSON.stringify(fu?.year?.slice(0, 11)));
r = await call('GET', `/api/statements/${nov.id}/report`);
const rowsOff = (r.json?.data?.units ?? []).filter(u => u.model === 'management_guarantee').flatMap(u => u.year.filter(y => y.gross != null && (y.gross - (y.deductions ?? 0) - (y.operator ?? 0)) !== y.net).map(y => `${u.code} ${y.month}`));
check("page 2: every month adds up, the gross deduction being the operator's share less any top-up", r.status === 200 && !rowsOff.length, rowsOff.join(', '));
x = await runSql(readFileSync(new URL('../../docs/data-fixes/2026-12-09-0463-owner-report-figures-oct26.sql', import.meta.url), 'utf8'));
check("0463 on a database without finance's units changes nothing", x.ok && x.notes.some(n => /nothing to do/.test(n)), x.error);

await dropAll();
done();
