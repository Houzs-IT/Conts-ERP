// ----------------------------------------------------------------------------
// Renovation's performance (owner, 29 Dec 2026: "reno 我要有performance（当月的sales） 和 actual 的reno PNL"; 21 Dec 2026:
// "跟着这个月的订单、预计的开销和实际的费用来算"): the orders customers signed in a period, and what those orders are
// expected to cost. The Profit and loss page's Renovation view puts the month's own costs and expenses from the ledger
// under them. None of it is ever booked.
//
//   GET /accounting/reports/reno-performance?from=YYYY-MM-DD&to=YYYY-MM-DD
//   PUT /accounting/reports/reno-performance/rates                         { fromMonth: YYYY-MM, rates: { package, … } | null }
//   PUT /accounting/reports/reno-performance/contracts/:docNo/signed-on    { signedOn: YYYY-MM-DD | null }
//
// Which orders: a renovation contract that is not cancelled counts in the month it was signed. That is the signed day finance
// gave it (reno_so_contracts.signed_on, for one entered later than it was signed), else the order's own date. Listed with
// why, and not counted:
//   · autocount: AutoCount had the contract before go-live (golive_contract_sen) and no signed day is given, so its date is
//     only the day it was entered here;
//   · other_month: entered in the period, signed outside it;
//   · not_contract: an ordinary sales order on a project, not turned into a contract yet.
// How much: the contract as it stands today, its variations with it.
// Expected cost: a share of the price by kind of work, which finance keeps from a month on (scm.reno_cost_rates). A The Conts
// contract is one package at one share. A Dream Crafter contract goes line by line, by the income account of the line's
// product; its discount lowers the sales and not the cost. Before the first month that has shares nothing is counted or
// listed: the orders of those months are only partly in this system.
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { compactChanges, fieldChange, recordEntityAudit, type AuditActor } from '../scm/lib/entity-audit';
import { canReadBooks, hasHouzsPerm } from '../scm/lib/houzs-perms';
import { todayMyt } from '../scm/lib/my-time';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { BILLING_ROWS, nominalSen, spreadByWeight, type DocLineRow } from '../scm/lib/reno-contract-lines';
import { recordSoAudit } from '../scm/lib/so-audit';
import { isIsoDay } from '../services/renovation/beta';
import { periodProblem } from './cleaning-charge';
import { findLineAccounts, type LineAccountKey } from './reno-accounts';
import { ADVANCE_PARENT } from './reno-advance-account';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Db = any;
type Row = Record<string, any>;

const POST_KEY = 'scm.payment_voucher.post';
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
/** The whole price is the sales: 10,000 basis points. */
const WHOLE_BP = 10_000;

/** What an order is priced in, each with its own share: The Conts' package, then the kinds of a Dream Crafter line. */
export const KINDS = ['package', 'fixture', 'carpentry', 'furniture', 'setup', 'fee'] as const;
export type Kind = (typeof KINDS)[number];
/** The expected cost of each kind from a month on, in basis points of the price. */
export type RateSet = { fromMonth: string } & Record<Kind, number>;
export type Brand = 'theconts' | 'dreamcrafter';
export type NotCounted = 'autocount' | 'not_contract' | 'other_month';

/** A kind by the first three digits of the product's income account; any other account is a fee. */
const KIND_OF: Record<string, Kind> = { '501': 'fixture', '502': 'carpentry', '503': 'furniture', '504': 'setup', '505': 'fee' };

/** Part of an order's price. `unsorted`: the product's code, when no income account says what kind it is. */
export type OrderPart = { kind: Kind | 'discount'; amountSen: number; unsorted?: string };
export type RenoOrder = {
  docNo: string;
  name: string;
  /** Null on an ordinary order: whose it is shows once it is a contract. */
  brand: Brand | null;
  orderDate: string;
  signedOn: string | null;
  isContract: boolean;
  wasInAutocount: boolean;
};
export type ListedOrder = {
  docNo: string; name: string; brand: Brand | null; orderDate: string; signedOn: string | null; salesSen: number;
  /** Why it is not counted; null when it is. */
  why: NotCounted | null;
};
/** A kind over a period. `ratesBp`: the shares its months were worked out at, in the months' order. */
export type KindTotal = { kind: Kind; salesSen: number; costSen: number; ratesBp: number[] };
/** What the orders signed in a period come to. `discountSen`: Dream Crafter's discounts, below zero. */
type Signed = { kinds: KindTotal[]; discountSen: number };
export type Performance = Signed & {
  /** The first month there is anything to show of; null when no shares are set. */
  startMonth: string | null;
  /** Each month that has orders counted, the oldest first; the period is their sum. */
  months: Array<Signed & { month: string }>;
  orders: ListedOrder[];
  /** Products counted as a fee because no income account says what they are. */
  unsorted: string[];
};

const isBetween = (day: string | null, from: string, to: string): boolean => day != null && day >= from && day <= to;
const startMonthOf = (rates: readonly RateSet[]): string | null => rates.map((r) => r.fromMonth).sort()[0] ?? null;

/** The orders a period lists: entered or signed in it, from the first month that has shares. */
export function ordersIn<T extends RenoOrder>(orders: readonly T[], rates: readonly RateSet[], from: string, to: string): T[] {
  const startMonth = startMonthOf(rates);
  if (!startMonth) return [];
  const first = `${startMonth}-01` > from ? `${startMonth}-01` : from;
  return orders.filter((o) => isBetween(o.orderDate, first, to) || isBetween(o.signedOn, first, to));
}

/** The period's performance (see the header). Pure. */
export function performanceOf(orders: ReadonlyArray<RenoOrder & { parts: OrderPart[] }>, rates: readonly RateSet[], from: string, to: string): Performance {
  const startMonth = startMonthOf(rates);
  const sets = [...rates].sort((a, b) => a.fromMonth.localeCompare(b.fromMonth));
  /* The amounts of each month, by kind. */
  const sales = new Map<string, Map<OrderPart['kind'], number>>();
  const unsorted = new Set<string>();
  const listed: ListedOrder[] = [];

  for (const o of ordersIn(orders, rates, from, to)) {
    const day = o.signedOn ?? o.orderDate;
    /* In the period, and not before the first month that has shares. */
    const isSignedNow = isBetween(day, from, to) && day.slice(0, 7) >= startMonth!;
    const why: NotCounted | null = !o.isContract ? 'not_contract'
      : o.wasInAutocount && !o.signedOn ? 'autocount'
        : isSignedNow ? null : 'other_month';
    listed.push({
      docNo: o.docNo, name: o.name, brand: o.brand, orderDate: o.orderDate, signedOn: o.signedOn,
      salesSen: o.parts.reduce((n, p) => n + p.amountSen, 0), why,
    });
    if (why) continue;
    const own = sales.get(day.slice(0, 7)) ?? new Map<OrderPart['kind'], number>();
    sales.set(day.slice(0, 7), own);
    for (const p of o.parts) {
      if (p.unsorted) unsorted.add(p.unsorted);
      own.set(p.kind, (own.get(p.kind) ?? 0) + p.amountSen);
    }
  }

  const months = [...sales].sort(([a], [b]) => a.localeCompare(b)).map(([month, own]) => {
    const rate = sets.filter((s) => s.fromMonth <= month).at(-1)!;
    return {
      month, discountSen: own.get('discount') ?? 0,
      kinds: KINDS.filter((k) => own.has(k)).map((kind): KindTotal => {
        const salesSen = own.get(kind)!;
        return { kind, salesSen, costSen: Math.round((salesSen * rate[kind]) / WHOLE_BP), ratesBp: [rate[kind]] };
      }),
    };
  });
  const kinds = KINDS.flatMap((kind): KindTotal[] => {
    const own = months.flatMap((m) => m.kinds.filter((k) => k.kind === kind));
    return own.length === 0 ? [] : [{
      kind, salesSen: own.reduce((n, k) => n + k.salesSen, 0), costSen: own.reduce((n, k) => n + k.costSen, 0), ratesBp: [...new Set(own.flatMap((k) => k.ratesBp))],
    }];
  });
  const dayOf = (o: ListedOrder): string => o.signedOn ?? o.orderDate;
  listed.sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || a.docNo.localeCompare(b.docNo));
  return { startMonth, kinds, discountSen: months.reduce((n, m) => n + m.discountSen, 0), months, orders: listed, unsorted: [...unsorted].sort() };
}

const failed = (what: string, e: unknown): Error => new Error(`renovation performance: ${what}: ${(e as { message?: string } | null)?.message ?? 'failed'}`);
async function readAll(q: (from: number, to: number) => any, what: string): Promise<Row[]> {
  const r = await paginateAll<Row>(q);
  if (r.error) throw failed(what, r.error);
  return r.data ?? [];
}
async function readIn<V extends string | number>(values: V[], q: (batch: V[], from: number, to: number) => any, what: string): Promise<Row[]> {
  const r = await chunkIn<Row, V>([...new Set(values)], q);
  if (r.error) throw failed(what, r.error);
  return r.data;
}

const rateSetOf = (r: Row): RateSet => ({
  fromMonth: String(r.from_month),
  package: Number(r.package_bp), fixture: Number(r.fixture_bp), carpentry: Number(r.carpentry_bp),
  furniture: Number(r.furniture_bp), setup: Number(r.setup_bp), fee: Number(r.fee_bp),
});
const RATE_COLUMNS = 'from_month, package_bp, fixture_bp, carpentry_bp, furniture_bp, setup_bp, fee_bp, set_by, set_at';
const rateRows = (sb: Db, companyId: number): Promise<Row[]> => readAll((f, t) => sb.from('reno_cost_rates')
  .select(RATE_COLUMNS).eq('company_id', companyId).order('from_month', { ascending: false }).range(f, t), 'percentages');
/** The company's shares, the newest month first, with who set them. */
const ratesAnswer = (rows: Row[]) => rows.map((r) => ({ ...rateSetOf(r), setBy: r.set_by ?? null, setAt: r.set_at ?? null }));

const isCancelled = (status: unknown): boolean => ['CANCELLED', 'RENO_CANCELLED'].includes(String(status ?? '').toUpperCase());
/** What an ordinary order is while it waits to be a contract (scm/lib/renovation-new-order.ts ordersToSign). */
const WAITING_STATUSES = ['CONFIRMED', 'READY_TO_SHIP'];
const THE_CONTS_ADVANCES = ADVANCE_PARENT.INHOUSE_RENOVATION.code.slice(0, 4);

/** Every renovation contract, and the ordinary orders on a project dated in the period. */
async function readOrders(sb: Db, companyId: number, from: string, to: string): Promise<Array<RenoOrder & { projectId: number | null }>> {
  const [contracts, signed, waiting] = await Promise.all([
    readAll((f, t) => sb.from('reno_so_contracts').select('so_doc_no, advance_account_code, golive_contract_sen, signed_on')
      .eq('company_id', companyId).order('so_doc_no').range(f, t), 'contracts'),
    readAll((f, t) => sb.from('mfg_sales_orders').select('doc_no, so_date, status, project_id, debtor_name')
      .eq('company_id', companyId).eq('so_kind', 'RENOVATION').order('doc_no').range(f, t), 'orders'),
    readAll((f, t) => sb.from('mfg_sales_orders').select('doc_no, so_date, status, project_id, debtor_name, so_kind')
      .eq('company_id', companyId).in('status', WAITING_STATUSES).not('project_id', 'is', null)
      .gte('so_date', from).lte('so_date', to).order('doc_no').range(f, t), 'orders not turned yet'),
  ]);
  const contractOf = new Map(contracts.map((k) => [String(k.so_doc_no), k]));
  const order = (o: Row, isContract: boolean): RenoOrder & { projectId: number | null } => {
    const k = isContract ? contractOf.get(String(o.doc_no)) : undefined;
    return {
      docNo: String(o.doc_no), name: String(o.debtor_name ?? '').trim(), projectId: o.project_id == null ? null : Number(o.project_id),
      brand: !isContract ? null : String(k?.advance_account_code ?? '').startsWith(THE_CONTS_ADVANCES) ? 'theconts' : 'dreamcrafter',
      orderDate: String(o.so_date ?? '').slice(0, 10), signedOn: k?.signed_on ? String(k.signed_on).slice(0, 10) : null,
      isContract, wasInAutocount: Number(k?.golive_contract_sen ?? 0) > 0,
    };
  };
  return [
    ...signed.filter((o) => !isCancelled(o.status)).map((o) => order(o, true)),
    ...waiting.filter((o) => o.so_kind !== 'RENOVATION').map((o) => order(o, false)),
  ];
}

type Item = { id: string; docNo: string; code: string; sen: number };
/** The price of a section sold as one sum, whose lines carry 0; the header discount of an order. */
const LUMP_SUM = 'RENO-ADJUST';
const DISCOUNT = 'RENO-DISCOUNT';

/** A Dream Crafter contract by kind: each line by its product, the discount apart. A lump sum goes to the lines inside it, in
    proportion to what each would have come to; one that holds text only, over every priced line. */
function partsByKind(own: readonly Item[], kindOf: (code: string) => Kind | undefined, linesInside: (lumpSumId: string) => DocLineRow[]): OrderPart[] {
  const work = own.filter((i) => i.code !== LUMP_SUM && i.code !== DISCOUNT);
  const amount = new Map(work.map((i) => [i.id, i.sen]));
  const parts: OrderPart[] = own.filter((i) => i.code === DISCOUNT).map((i) => ({ kind: 'discount', amountSen: i.sen }));
  const share = (sen: number, over: ReadonlyArray<[id: string, weight: number]>): void =>
    spreadByWeight(sen, over.map(([, weight]) => weight)).forEach((part, n) => amount.set(over[n]![0], amount.get(over[n]![0])! + part));
  let textOnlySen = 0;
  for (const lump of own.filter((i) => i.code === LUMP_SUM)) {
    const carriers = linesInside(lump.id).filter((l) => l.so_item_id != null && amount.has(l.so_item_id));
    if (carriers.length === 0) textOnlySen += lump.sen;
    share(lump.sen, carriers.map((l) => [l.so_item_id!, nominalSen(l)]));
  }
  /* Last, so that each line has its own lump sum by then. */
  const priced = [...amount].filter(([, sen]) => sen > 0);
  if (textOnlySen !== 0 && priced.length === 0) parts.push({ kind: 'fee', amountSen: textOnlySen, unsorted: LUMP_SUM });
  share(textOnlySen, priced);
  for (const i of work) {
    const amountSen = amount.get(i.id)!;
    if (amountSen === 0) continue;
    const kind = kindOf(i.code);
    parts.push(kind ? { kind, amountSen } : { kind: 'fee', amountSen, unsorted: i.code || '(no code)' });
  }
  return parts;
}

/** Each order's price in parts. Only a Dream Crafter contract is taken apart; any other order is one amount. */
async function readParts(sb: Db, companyId: number, orders: readonly RenoOrder[]): Promise<Map<string, OrderPart[]>> {
  const items = (await readIn(orders.map((o) => o.docNo), (b, f, t) => sb.from('mfg_sales_order_items').select('id, doc_no, item_code, total_sen, cancelled')
    .eq('company_id', companyId).in('doc_no', b).order('id').range(f, t), 'order lines'))
    .filter((i) => i.cancelled !== true && !BILLING_ROWS.has(String(i.item_code ?? '')))
    .map((i): Item => ({ id: String(i.id), docNo: String(i.doc_no), code: String(i.item_code ?? ''), sen: Number(i.total_sen ?? 0) }));
  const byLine = new Set(orders.filter((o) => o.brand === 'dreamcrafter').map((o) => o.docNo));
  const lines = items.filter((i) => byLine.has(i.docNo));

  const [products, sections] = await Promise.all([
    readIn(lines.map((i) => i.code).filter((code) => code && !code.startsWith('RENO-')), (b, f, t) => sb.from('mfg_products')
      .select('id, code, category_group, sub_category, status').eq('company_id', companyId).in('code', b).order('id').range(f, t), 'products'),
    readIn(lines.filter((i) => i.code === LUMP_SUM).map((i) => i.id), (b, f, t) => sb.from('reno_doc_sections')
      .select('id, so_item_id').in('so_item_id', b).order('id').range(f, t), 'lump sums'),
  ]);
  /* The product in use first, as the contract's own booking reads it (scm/lib/reno-contract-lines.ts). */
  const productOf = new Map<string, LineAccountKey>();
  for (const p of [...products].sort((x, y) => Number(y.status === 'ACTIVE') - Number(x.status === 'ACTIVE'))) {
    if (!productOf.has(String(p.code))) productOf.set(String(p.code), { group: String(p.category_group ?? ''), subCategory: p.sub_category ?? null });
  }
  const [accounts, inside] = await Promise.all([
    findLineAccounts(sb, companyId, [...productOf.values()], 'sales_account'),
    readIn(sections.map((s) => String(s.id)), (b, f, t) => sb.from('reno_doc_lines')
      .select('id, section_id, so_item_id, qty, measure, unit_price_sen, amount_override_sen, is_foc').in('section_id', b).order('id').range(f, t), 'lines of lump sums'),
  ]);
  if (!accounts.ok) throw failed('income accounts', { message: accounts.reason });
  const kindOf = (code: string): Kind | undefined => {
    const product = productOf.get(code);
    return KIND_OF[(product && accounts.find(product)?.slice(0, 3)) ?? ''];
  };
  const linesInside = (lumpSumId: string): DocLineRow[] => {
    const section = sections.find((s) => String(s.so_item_id) === lumpSumId);
    return section ? (inside as Array<DocLineRow & Row>).filter((l) => l.section_id === section.id) : [];
  };
  return new Map(orders.map((o) => {
    const own = items.filter((i) => i.docNo === o.docNo);
    return [o.docNo, byLine.has(o.docNo) ? partsByKind(own, kindOf, linesInside) : [{ kind: 'package', amountSen: own.reduce((n, i) => n + i.sen, 0) }]];
  }));
}

export async function renoPerformance(sb: Db, companyId: number, from: string, to: string) {
  const [rates, all] = await Promise.all([rateRows(sb, companyId), readOrders(sb, companyId, from, to)]);
  const sets = rates.map(rateSetOf);
  const due = ordersIn(all, sets, from, to);
  const [parts, projects] = await Promise.all([
    readParts(sb, companyId, due),
    readIn(due.map((o) => o.projectId).filter((id): id is number => id != null), (b, f, t) => sb.schema('public').from('projects')
      .select('id, name').eq('company_id', companyId).in('id', b).order('id').range(f, t), 'projects'),
  ]);
  const projectName = new Map(projects.map((p) => [Number(p.id), String(p.name ?? '').trim()]));
  const orders = due.map((o) => ({ ...o, name: (o.projectId != null && projectName.get(o.projectId)) || o.name, parts: parts.get(o.docNo) ?? [] }));
  return { from, to, ...performanceOf(orders, sets, from, to), rates: ratesAnswer(rates) };
}

export const renoPerformanceHandler = async (c: Ctx): Promise<Response> => {
  /* A P&L figure: the statements' own key, as the P&L. */
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  try { return c.json(await renoPerformance(c.get('supabase'), co.companyId, from, to)); }
  catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};

const who = (c: Ctx): string => String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown');
const refused = (c: Ctx, message: string): Response => c.json({ error: 'validation', message }, 400);
async function readBody(c: Ctx): Promise<Record<string, unknown> | null> {
  try { return await c.req.json(); } catch { return null; }
}
const isShare = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= WHOLE_BP;

/** One month's shares, all six together; null takes the month's own set back, so the month before it goes on. */
export const putRenoCostRatesHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, POST_KEY)) return c.json({ error: "You don't have permission to change the cost percentages." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const body = await readBody(c);
  if (!body) return c.json({ error: 'invalid_json' }, 400);
  const fromMonth = String(body.fromMonth ?? '');
  if (!MONTH.test(fromMonth)) return refused(c, 'Choose the month the percentages start from.');
  const given = body.rates as Partial<Record<Kind, unknown>> | null | undefined;
  if (given === undefined || (given !== null && !KINDS.every((k) => isShare(given[k])))) return refused(c, 'Every percentage is between 0% and 100%.');
  const sb = c.get('supabase');
  try {
    const was = (await rateRows(sb, co.companyId)).find((r) => r.from_month === fromMonth);
    const changes = compactChanges(KINDS.map((k) => fieldChange(`reno_cost_rates ${fromMonth} ${k}`, was?.[`${k}_bp`], given?.[k])));
    const row = given && {
      company_id: co.companyId, from_month: fromMonth, ...Object.fromEntries(KINDS.map((k) => [`${k}_bp`, given[k]])),
      set_by: who(c), set_at: new Date().toISOString(),
    };
    const saved = row
      ? await sb.from('reno_cost_rates').upsert(row, { onConflict: 'company_id,from_month' })
      : await sb.from('reno_cost_rates').delete().eq('company_id', co.companyId).eq('from_month', fromMonth);
    if (saved.error) throw failed('percentages', saved.error);
    if (changes.length > 0) {
      await recordEntityAudit(sb, {
        entityType: 'LEDGER_SETTINGS', entityId: String(co.companyId), action: 'UPDATE', companyId: co.companyId,
        actor: c.get('houzsUser') as AuditActor | undefined, fieldChanges: changes,
      });
    }
    return c.json({ rates: ratesAnswer(await rateRows(sb, co.companyId)) });
  } catch (e) { return c.json({ error: 'save_failed', reason: (e as Error).message }, 500); }
};

/** The day the customer signed a contract entered later; null goes back to the order's own date. */
export const putSignedOnHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, POST_KEY)) return c.json({ error: "You don't have permission to change the day an order was signed." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const body = await readBody(c);
  if (!body) return c.json({ error: 'invalid_json' }, 400);
  const signedOn = body.signedOn ?? null;
  if (signedOn !== null && !isIsoDay(signedOn)) return refused(c, 'Choose the day the customer signed.');
  if (signedOn !== null && signedOn > todayMyt()) return refused(c, 'The day the customer signed cannot be after today.');
  const docNo = String(c.req.param('docNo') ?? '');
  const sb = c.get('supabase');
  const contract = () => sb.from('reno_so_contracts');
  const { data: was, error } = await contract().select('so_doc_no, signed_on').eq('company_id', co.companyId).eq('so_doc_no', docNo).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!was) return c.json({ error: 'not_found', message: `${docNo} is not a renovation contract.` }, 404);
  const before = was.signed_on ? String(was.signed_on).slice(0, 10) : null;
  if (before !== signedOn) {
    const saved = await contract().update({ signed_on: signedOn }).eq('company_id', co.companyId).eq('so_doc_no', docNo);
    if (saved.error) return c.json({ error: 'save_failed', reason: saved.error.message }, 500);
    await recordSoAudit(sb, { docNo, action: 'UPDATE_DETAILS', actorName: who(c), fieldChanges: [{ field: 'signedOn', from: before, to: signedOn }] });
  }
  return c.json({ docNo, signedOn });
};
