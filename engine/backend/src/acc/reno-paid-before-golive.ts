/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in acc/ */
type Db = any;

export interface PreGoLiveContract {
  soDocNo: string; debtorCode: string; soDate: string | null; billedBeforeGoLiveSen: number;
  contractSen?: number | null;
  autocountReceivedSen?: number | null;
  incomeSen?: number;
}

/** What the ERP never bills again on a contract AutoCount had: what AutoCount had taken to income of it before go-live.
    The figure given is the answer, 0 included (booked whole, no income taken yet: all of it is still to bill). Blank is a
    contract whose figure was never given (migration 0510: the ones AutoCount had finished): the whole contract it booked.
    scm/lib/renovation-billing reads the same rule in SQL (INVOICED_BEFORE_GOLIVE_SQL). */
export function billedBeforeGoLiveOf(k: { billed_before_golive_sen?: number | string | null; golive_contract_sen?: number | string | null } | null | undefined): number {
  return Number(k?.billed_before_golive_sen ?? k?.golive_contract_sen ?? 0) || 0;
}

/** Paid before go-live per contract (see the header). `owedByDebtor`: what each customer code still owed at go-live,
    net of what it had paid ahead (a negative owes nothing). A contract with no customer code owes its whole amount:
    nothing says it was paid. */
export function allocatePaidBeforeGoLive(contracts: readonly PreGoLiveContract[], owedByDebtor: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const byDebtor = new Map<string, PreGoLiveContract[]>();
  for (const c of contracts) {
    const billed = Math.max(0, Math.trunc(Number(c.billedBeforeGoLiveSen) || 0));
    const code = String(c.debtorCode).trim();
    if (billed === 0 || !code) { out.set(c.soDocNo, 0); continue; }
    byDebtor.set(code, [...(byDebtor.get(code) ?? []), { ...c, billedBeforeGoLiveSen: billed }]);
  }
  for (const [code, list] of byDebtor) {
    const net = Math.trunc(Number(owedByDebtor.get(code) ?? 0) || 0);
    let owed = Math.max(0, net);
    let ahead = Math.max(0, -net);
    const oldestFirst = [...list].sort((a, b) => String(a.soDate ?? '9999').localeCompare(String(b.soDate ?? '9999')) || a.soDocNo.localeCompare(b.soDocNo));
    for (const c of oldestFirst) {
      const owes = Math.min(owed, c.billedBeforeGoLiveSen);
      owed -= owes;
      const room = c.contractSen == null ? 0 : Math.max(0, Math.trunc(Number(c.contractSen) || 0) - c.billedBeforeGoLiveSen);
      const extra = owes > 0 ? 0 : Math.min(ahead, room);
      ahead -= extra;
      out.set(c.soDocNo, c.billedBeforeGoLiveSen - owes + extra);
    }
  }
  for (const c of contracts) {
    const got = c.autocountReceivedSen;
    if (got != null && Number.isFinite(Number(got))) out.set(c.soDocNo, Math.max(0, Math.trunc(Number(got))));
  }
  return out;
}

const heldToContract = (c: PreGoLiveContract, paidSen: number): number =>
  c.autocountReceivedSen != null || c.contractSen == null ? paidSen : Math.min(paidSen, Math.max(c.contractSen, c.incomeSen ?? 0));

/** How much of `creditSen`, one customer's opening credit, its contracts count as paid before go-live: what they count
    beyond what was paid on AutoCount's invoices, which is what AutoCount had invoiced less `owedSen` (still owed on the
    customer's opening invoices, the credit not taken off). The rest is the customer's to spend. */
export function openingCreditCounted(contracts: readonly PreGoLiveContract[], owedSen: number, creditSen: number): number {
  if (!(creditSen > 0)) return 0;
  const sum = (of: (c: PreGoLiveContract) => number): number => contracts.reduce((s, c) => s + of(c), 0);
  const paid = allocatePaidBeforeGoLive(contracts, new Map(contracts.map((c) => [String(c.debtorCode).trim(), owedSen - creditSen])));
  const paidOnInvoices = Math.max(0, sum((c) => c.billedBeforeGoLiveSen) - Math.max(0, owedSen));
  return Math.min(creditSen, Math.max(0, sum((c) => heldToContract(c, paid.get(c.soDocNo) ?? 0)) - paidOnInvoices));
}

const LIVE_INVOICE = (status: unknown): boolean => !['DRAFT', 'CANCELLED', 'VOID'].includes(String(status ?? '').toUpperCase());

const read = async (q: any, what: string): Promise<any[]> => {
  const { data, error } = await q;
  if (error) throw new Error(`paid before go-live: ${what}: ${error.message ?? error}`);
  return (data ?? []) as any[];
};

type CustomersAtGoLive = {
  contracts: PreGoLiveContract[];
  owedOf: Map<string, number>;
  aheadOf: Map<string, number>;
};

/** What the ERP was given of these customers at go-live, read through PostgREST. Throws on a read that fails.
    `companyId` null is a company that could not be resolved: no predicate, as the credit balance reads it. */
async function readAtGoLive(sb: Db, companyId: number | null, codes: readonly string[]): Promise<CustomersAtGoLive> {
  const own = (q: any): any => (companyId == null ? q : q.eq('company_id', companyId));
  const [orders, sis, credits] = await Promise.all([
    read(own(sb.from('mfg_sales_orders').select('doc_no, debtor_code, so_date, status, local_total_sen')).in('debtor_code', codes), 'customer orders'),
    read(own(sb.from('sales_invoices').select('debtor_code, total_sen, status')).eq('opening_balance', true).in('debtor_code', codes), 'opening invoices'),
    read(own(sb.from('customer_credits').select('debtor_code, amount_sen')).eq('source_type', 'OPENING').in('debtor_code', codes), 'opening credits'),
  ]);
  const liveOrders = orders.filter((o) => String(o.status ?? '') !== 'CANCELLED');
  const rows = liveOrders.length === 0 ? [] : await read(sb.from('reno_so_contracts').select('so_doc_no, billed_before_golive_sen, golive_contract_sen, autocount_received_sen')
    .in('so_doc_no', liveOrders.map((o) => String(o.doc_no))), 'contracts');
  const billedOf = new Map(rows.map((c) => [String(c.so_doc_no), Math.max(Number(c.billed_before_golive_sen ?? 0), Number(c.golive_contract_sen ?? 0))]));
  const owedOf = new Map<string, number>();
  for (const i of sis) if (LIVE_INVOICE(i.status)) owedOf.set(String(i.debtor_code), (owedOf.get(String(i.debtor_code)) ?? 0) + Number(i.total_sen ?? 0));
  const aheadOf = new Map<string, number>();
  for (const c of credits) aheadOf.set(String(c.debtor_code), (aheadOf.get(String(c.debtor_code)) ?? 0) + Number(c.amount_sen ?? 0));
  const receivedOf = new Map(rows.filter((c) => c.autocount_received_sen != null).map((c) => [String(c.so_doc_no), Number(c.autocount_received_sen)]));
  const incomeOf = new Map(rows.map((c) => [String(c.so_doc_no), billedBeforeGoLiveOf(c)]));
  const contracts = liveOrders.filter((o) => (billedOf.get(String(o.doc_no)) ?? 0) > 0 || receivedOf.has(String(o.doc_no))).map((o) => ({
    soDocNo: String(o.doc_no), debtorCode: String(o.debtor_code ?? ''), soDate: o.so_date ? String(o.so_date).slice(0, 10) : null,
    billedBeforeGoLiveSen: billedOf.get(String(o.doc_no)) ?? 0, contractSen: o.local_total_sen == null ? null : Number(o.local_total_sen),
    autocountReceivedSen: receivedOf.get(String(o.doc_no)) ?? null, incomeSen: incomeOf.get(String(o.doc_no)) ?? 0,
  }));
  return { contracts, owedOf, aheadOf };
}

export type GoLiveMoney = { paidSen: number; billedSen: number; aheadSen: number };

export async function goLiveMoneyOf(sb: Db, companyId: number, soDocNos: readonly string[]): Promise<Map<string, GoLiveMoney>> {
  const out = new Map<string, GoLiveMoney>();
  const docs = [...new Set(soDocNos)];
  if (docs.length === 0) return out;
  const mine = await read(sb.from('mfg_sales_orders').select('doc_no, debtor_code').eq('company_id', companyId).in('doc_no', docs), 'orders');
  const codes = [...new Set(mine.map((o) => String(o.debtor_code ?? '').trim()).filter(Boolean))];
  if (codes.length === 0) return out;
  const at = await readAtGoLive(sb, companyId, codes);
  const paid = allocatePaidBeforeGoLive(at.contracts, new Map(codes.map((c) => [c, (at.owedOf.get(c) ?? 0) - (at.aheadOf.get(c) ?? 0)])));
  const contractOf = new Map(at.contracts.map((c) => [c.soDocNo, c]));
  for (const d of docs) {
    const c = contractOf.get(d);
    const paidSen = c ? heldToContract(c, paid.get(d) ?? 0) : 0;
    const billedSen = c?.incomeSen ?? 0;
    out.set(d, { paidSen, billedSen, aheadSen: paidSen - billedSen });
  }
  return out;
}

export async function paidBeforeGoLiveOf(sb: Db, companyId: number, soDocNos: readonly string[]): Promise<Map<string, number>> {
  return new Map([...await goLiveMoneyOf(sb, companyId, soDocNos)].map(([doc, m]) => [doc, m.paidSen]));
}

/** The part of a customer's opening credit its renovation contracts count as paid already (openingCreditCounted): money
    it can no longer spend on an invoice. 0 with no contract AutoCount had. Throws on a read that fails. */
export async function openingCreditOnContracts(sb: Db, companyId: number | null, debtorCode: string): Promise<number> {
  const code = debtorCode.trim();
  if (!code) return 0;
  const at = await readAtGoLive(sb, companyId, [code]);
  return openingCreditCounted(at.contracts, at.owedOf.get(code) ?? 0, at.aheadOf.get(code) ?? 0);
}
