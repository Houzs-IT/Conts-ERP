// ----------------------------------------------------------------------------
// What a month's Make final owes owners (chew, 21 Dec 2026: "应该先记欠账，然后payment还钱"). Two AP invoices a month, each with
// every unit on a line of its own ("开一张list 全部"), for what the Unit report pays that owner:
//   PS   a share of the income: supplier PROFIT SHARING, the month's last day, Dr 652-0000 / Cr 400-0000;
//   LT   a rent, for units on a long-term contract, let on to a tenant or for our own use: supplier LONG TERM RENTAL, the
//        1st of the next month ("对，算 12 月"), Dr 651-0000 / Cr 400-0000.
// Both sides name the unit. Paid on the Unit report pays them, a voucher line for a line ("我还钱才是开voucher";
// owner-payments.ts).
//
// Beside each stands one entry for the month's O2 (source OWO). It moves every credit and charge from that cost to where
// it belongs (owner-o2.ts), so 652-0000 and 651-0000 keep what the contracts give:
//   a charge   Dr 652-0000 / Cr the account of the payment it takes back;
//   a credit   Dr 405-0005, where it stands since it was entered (owner-bills.ts), or else its own account / Cr 652-0000;
//   what a unit is short   Dr 305-0001 / Cr 652-0000, so nobody is paid less than nothing and what it is short of (the
//              charges, and the owner's part of a month that lost) is in its own month; the later month that deducts it
//              takes it back, Dr 652-0000 / Cr 305-0001.
//
// Property OS sends the month whole (functions/_lib/ownerLedger.ts) after a Make final or when asked on the Unit report.
// What already says the same is left alone. Otherwise the invoice keeps its number, and its entry is reversed on its own
// day and posted again, so the month moves by the difference. A unit whose statement waits (unlocked, not final again)
// keeps its line: unlocking moves nothing. A kind is refused, with nothing of it written, when a unit already paid would
// be owed another amount, or when somebody keyed the same bill by hand.
// October 2026 and before are in AutoCount.
// ----------------------------------------------------------------------------
import { reverseJournal } from '../acc/engine';
import { addMonths, monthEnd } from '../acc/dashboard';
import { apControlOf, resolveRoles, type RuleLine } from '../acc/rules';
import { docMonthTag, mintMonthlyDocNo } from '../scm/lib/doc-no';
import { findDuplicateSupplierBill } from '../scm/lib/duplicate-supplier-bill';
import { chunkIn } from '../scm/lib/paginate-all';
import { fmtSen } from '../scm/shared/format';
import type { ManagedUnit, MonthRent } from './month-entries';
import { onUsersTeams } from './own-use';
import { OWED_FOR_BILLS } from './owner-bills';
import { bookedAtEntry, RENT_ACCOUNT, SHARE_ACCOUNT, sortO2, type O2Item, type O2Part, type SortedO2 } from './owner-o2';
import { ownerLineKey, unitsPaid } from './owner-vouchers';
import { book, bookedEntries, saysTheSame, takeBack, type BookedEntry, type PlannedEntry } from './planned-entries';
import type { Staff } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export const OWNER_O2_SOURCE = 'OWO';
export const OWNERS_OWED_FROM = '2026-11';
export type OwnerKind = 'PS' | 'LT';
/** A month as Property OS sends it. `lines`: each unit on a final statement (or on a rent with no statement), with what
 *  its owner is paid and the O2 in that. `managed`: each unit we only manage on a final statement, and `rents`: what the
 *  tenants of the units we rent to let on owe for it (month-entries.ts); null in a call from before either was sent, which
 *  leaves them as they are. Waiting: statements that are drafts, and units with nothing final. */
export type OwnerMonth = {
  month: string;
  lines: Array<{ kind: OwnerKind; statementId: string | null; unitId: string; payoutSen: number; o2: O2Item[] }>;
  managed: ManagedUnit[] | null;
  rents: MonthRent[] | null;
  waitingStatements: string[];
  waitingUnits: string[];
};

const KINDS: Record<OwnerKind, { supplier: string; account: string; what: string; day: (month: string) => string }> = {
  PS: { supplier: '400-P002', account: SHARE_ACCOUNT, what: "Owners' share", day: monthEnd },
  LT: { supplier: '400-L002', account: RENT_ACCOUNT, what: "Owners' rent", day: (month) => `${addMonths(month, 1)}-01` },
};
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "PS NOV26", "LT DEC26": the bill's name, as finance writes it on the bank transfer; "LM NOV26" for an entry beside them. */
export const refOf = (kind: Standing['kind'], day: string): string => `${kind} ${MONTHS[Number(day.slice(5, 7)) - 1]}${day.slice(2, 4)}`;
/** The same, of a report month: its rents are the next month's. */
export const ownersRef = (kind: OwnerKind, month: string): string => refOf(kind, KINDS[kind].day(month));

type InvoiceLine = { statementId: string | null; unitId: string; amountSen: number };
type Supplier = { id: string; code: string | null; name: string | null; control_account?: string | null };
export type KindPlan = {
  month: string; kind: OwnerKind; ref: string; day: string; supplier: Supplier | null;
  /** The invoice and the O2 entry, as they stand and as the month says. */
  had: { id: string; no: string; paidSen: number; lines: InvoiceLine[] } | null;
  want: InvoiceLine[];
  hadO2: BookedEntry | null;
  wantO2: PlannedEntry | null;
  sameInvoice: boolean; sameO2: boolean;
  refused: string | null;
};

const total = (lines: ReadonlyArray<{ amountSen: number }>): number => lines.reduce((n, l) => n + l.amountSen, 0);
const keyOf = (l: InvoiceLine): string => `${ownerLineKey(l)}|${l.amountSen}`;
const sameLines = (a: readonly InvoiceLine[], b: readonly InvoiceLine[]): boolean => a.map(keyOf).sort().join() === b.map(keyOf).sort().join();

/** One unit's O2 moved off the account it is in, the share or the rent (`account`): a line each, and the unit's own on that
 *  account, with these words. */
export function movedO2(account: string, unitId: string, o2: ReadonlyArray<{ item: O2Item; parts: O2Part[] }>, chart: SortedO2['chart'], notes = 'O2'): RuleLine[] {
  const lines: RuleLine[] = [];
  let moved = 0;
  for (const { item, parts } of o2) for (const p of parts) {
    const owed = item.id != null && bookedAtEntry(p, chart);
    const to = owed ? { accountCode: OWED_FOR_BILLS, department: 'rental' as const } : { accountCode: p.code, department: p.department, subDepartmentId: p.subId, projectId: p.projectId };
    if (to.accountCode === account || !chart.get(to.accountCode)?.open) continue;
    lines.push({ ...to, unitId, notes: item.text ?? null, debitSen: Math.max(p.amount, 0), creditSen: Math.max(-p.amount, 0) });
    moved += p.amount;
  }
  return moved === 0 ? lines : [{ accountCode: account, department: 'rental', unitId, notes, debitSen: Math.max(-moved, 0), creditSen: Math.max(moved, 0) }, ...lines];
}

/** The invoice a month and kind has, with its lines. */
async function invoiceOf(db: any, companyId: number, month: string, kind: OwnerKind): Promise<KindPlan['had']> {
  const { data, error } = await db.from('ap_invoices').select('id, invoice_number, paid_sen').eq('company_id', companyId).eq('owner_month', month).eq('owner_kind', kind).neq('status', 'CANCELLED').maybeSingle();
  if (error) throw new Error(`owners' invoice: ${error.message}`);
  if (!data) return null;
  const lines = await db.from('ap_invoice_lines').select('unit_id, amount_sen, owner_statement_id').eq('company_id', companyId).eq('invoice_id', data.id).order('line_no');
  if (lines.error) throw new Error(`owners' invoice: ${lines.error.message}`);
  return {
    id: String(data.id), no: String(data.invoice_number), paidSen: Number(data.paid_sen ?? 0),
    lines: (lines.data as Array<Record<string, any>>).map((l) => ({ statementId: l.owner_statement_id ?? null, unitId: String(l.unit_id), amountSen: Number(l.amount_sen) })),
  };
}

async function supplierOf(db: any, companyId: number, kind: OwnerKind): Promise<Supplier | null> {
  const { data, error } = await db.from('suppliers').select('id, code, name, control_account').eq('company_id', companyId).eq('code', KINDS[kind].supplier).maybeSingle();
  if (error) throw new Error(`suppliers: ${error.message}`);
  return data ?? null;
}

/** What a month owes owners of a kind, for paying it: the bill's name, its supplier and the invoice, if recorded. */
export async function ownersBill(db: any, companyId: number, month: string, kind: OwnerKind): Promise<{ ref: string; what: string; supplier: Supplier | null; invoice: KindPlan['had'] }> {
  const [supplier, invoice] = await Promise.all([supplierOf(db, companyId, kind), invoiceOf(db, companyId, month, kind)]);
  return { ref: ownersRef(kind, month), what: KINDS[kind].what, supplier, invoice };
}

/** Units by id, as the ledger names them: building and unit. Throws on one the system does not hold. */
export async function unitNames(db: any, ids: string[]): Promise<Map<string, string>> {
  const r = await chunkIn<Record<string, any>>([...new Set(ids)], (part, f, t) => db.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', part).order('id').range(f, t));
  if (r.error) throw new Error(`units: ${r.error.message}`);
  const names = new Map(r.data.map((u) => [String(u.id), `${u.building ?? ''} ${u.unit_code || u.unit_number || ''}`.trim() || String(u.id)]));
  if (ids.some((id) => !names.has(id))) throw new Error('A line names a unit the system does not hold.');
  return names;
}

/** How each kind stands, and what the month says it should be. Reads only. */
export async function planOwnerMonth(db: any, companyId: number, m: OwnerMonth): Promise<KindPlan[]> {
  const items = m.lines.flatMap((l, at) => l.o2.map((item) => ({ ...item, unitId: l.unitId, at })));
  const sorted = await sortO2(db, companyId, items);
  const o2At = new Map<number, Array<{ item: O2Item; parts: O2Part[] }>>();
  items.forEach((item, i) => o2At.set(item.at, [...(o2At.get(item.at) ?? []), { item, parts: sorted.parts[i]! }]));
  const sent = new Set(m.lines.map((l) => l.unitId));
  const waitingStatements = new Set(m.waitingStatements), waitingUnits = new Set(m.waitingUnits);

  const plans: KindPlan[] = [];
  for (const kind of ['PS', 'LT'] as const) {
    const k = KINDS[kind], day = k.day(m.month), ref = refOf(kind, day);
    const had = await invoiceOf(db, companyId, m.month, kind);
    const hadO2 = (await bookedEntries(db, companyId, OWNER_O2_SOURCE, `${OWNER_O2_SOURCE}-${m.month}-${kind}`)).at(0) ?? null;
    /* What waits keeps what it has, unless its unit is final elsewhere by now. */
    const kept = (had?.lines ?? []).filter((l) => !sent.has(l.unitId) && ((l.statementId && waitingStatements.has(l.statementId)) || waitingUnits.has(l.unitId)));
    const keptUnits = new Set([...waitingUnits, ...kept.map((l) => l.unitId)].filter((u) => !sent.has(u)));
    const own = m.lines.flatMap((l, at) => (l.kind === kind ? [{ ...l, at }] : []));
    const want = [...own.filter((l) => l.payoutSen > 0).map((l) => ({ statementId: l.statementId, unitId: l.unitId, amountSen: l.payoutSen })), ...kept];
    const o2Lines = [
      ...own.flatMap((l) => movedO2(k.account, l.unitId, o2At.get(l.at) ?? [], sorted.chart)),
      ...(hadO2?.lines ?? []).filter((l) => l.unitId && keptUnits.has(l.unitId)),
    ];
    const wantO2 = o2Lines.length ? (await onUsersTeams(db, companyId, [{ docNo: `${OWNER_O2_SOURCE}-${m.month}-${kind}`, entryDate: day, narration: `O2 of ${ref}, on the accounts it belongs to`, lines: o2Lines }]))[0]! : null;

    const plan: KindPlan = {
      month: m.month, kind, ref, day, supplier: await supplierOf(db, companyId, kind), had, want, hadO2, wantO2, refused: null,
      sameInvoice: sameLines(had?.lines ?? [], want), sameO2: wantO2 && hadO2 ? saysTheSame(wantO2, hadO2) : !wantO2 && !hadO2,
    };
    plan.refused = plan.sameInvoice ? null : await refusalOf(db, companyId, plan);
    plans.push(plan);
  }
  return plans;
}

/** Why a kind's invoice cannot be made or changed, or null. */
async function refusalOf(db: any, companyId: number, p: KindPlan): Promise<string | null> {
  if (!p.supplier) return `Supplier ${KINDS[p.kind].supplier} is not on the supplier list.`;
  if (p.had) {
    const want = new Map(p.want.map((l) => [ownerLineKey(l), l.amountSen]));
    const moved = [...await unitsPaid(db, companyId, p.month, p.kind)].find(([line, paid]) => want.get(line) !== paid.amountSen)?.[1];
    if (!moved) return total(p.want) < p.had.paidSen ? `${p.had.no} has ${fmtSen(p.had.paidSen)} paid already, and ${p.ref} now comes to ${fmtSen(total(p.want))}. Cancel that payment first.` : null;
    const name = (await unitNames(db, [moved.unitId])).get(moved.unitId), now = want.get(ownerLineKey(moved));
    return `${moved.pvNumber} pays ${name} ${fmtSen(moved.amountSen)} for ${p.ref}, and it now comes to ${now == null ? 'nothing' : fmtSen(now)}. Cancel that voucher first.`;
  }
  const dup = await findDuplicateSupplierBill(db, 'ap_invoices', { companyId, supplierId: p.supplier.id, ref: p.ref, excludeId: null, quotation: false });
  if (!dup.ok) throw new Error(`owners' invoice: ${dup.reason}`);
  return dup.duplicate ? `${dup.duplicate.invoiceNumber} was keyed by hand for ${p.ref}. Cancel it first, so the month is owed once.` : null;
}

/** Writes what a plan says is missing or changed, and leaves the plan as it then stands. `tx` is a transaction; throws,
 *  so that nothing of it stays, when the ledger refuses an entry. */
export async function saveOwnerMonth(tx: any, companyId: number, plans: KindPlan[], by: Pick<Staff, 'userId' | 'name'>, docPrefix: string): Promise<void> {
  const open = plans.filter((p) => !p.refused);
  const names = await unitNames(tx, open.flatMap((p) => (p.sameInvoice ? [] : p.want.map((l) => l.unitId))));
  for (const p of open) {
    if (!p.sameInvoice) { p.had = await saveInvoice(tx, companyId, p, names, by, docPrefix); p.sameInvoice = true; }
    if (!p.sameO2) {
      if (p.hadO2) await takeBack(tx, companyId, OWNER_O2_SOURCE, p.hadO2, `the O2 of ${p.ref} changed`);
      if (p.wantO2) await book(tx, companyId, OWNER_O2_SOURCE, p.wantO2);
      p.sameO2 = true;
    }
  }
}

async function saveInvoice(tx: any, companyId: number, p: KindPlan, names: ReadonlyMap<string, string>, by: Pick<Staff, 'userId' | 'name'>, docPrefix: string): Promise<KindPlan['had']> {
  const supplier = p.supplier!, account = KINDS[p.kind].account, now = new Date().toISOString();
  const lines = [...p.want].sort((a, b) => names.get(a.unitId)!.localeCompare(names.get(b.unitId)!, 'en', { numeric: true }));
  const no = p.had?.no ?? await mintMonthlyDocNo(tx, 'ap_invoices', 'invoice_number', `${docPrefix}API-${docMonthTag(p.day)}`);
  const paid = p.had?.paidSen ?? 0, sum = total(lines);
  const status = lines.length === 0 ? 'CANCELLED' : paid === 0 ? 'POSTED' : sum <= paid ? 'PAID' : 'PARTIALLY_PAID';
  const fail = (what: string, error: { message: string } | null | undefined): void => { if (error) throw new Error(`${no}: ${what} (${error.message})`); };
  let id = p.had?.id;
  if (id) {
    /* Only as it was read: a voucher that paid it since then makes this wait, not overwrite. */
    const { data, error } = await tx.from('ap_invoices').update({ status, updated_at: now, ...(lines.length ? { total_sen: sum } : { cancelled_at: now, cancelled_by: by.name }) })
      .eq('company_id', companyId).eq('id', id).eq('paid_sen', paid).neq('status', 'CANCELLED').select('id').maybeSingle();
    fail('not saved', error);
    if (!data) throw new Error(`${no} was paid or cancelled just now. Try again.`);
    const back = await reverseJournal(tx, { companyId, sourceType: 'API', sourceDocNo: no, onOriginalDate: true, narration: (o) => `Reversal of ${o.je_no}: ${no} follows the Unit report` });
    if (!back.ok) throw new Error(`${no}: ${back.reason ?? back.status}`);
    /* A cancelled one keeps its lines, like any other bill. */
    if (lines.length === 0) return null;
    fail('old lines not removed', (await tx.from('ap_invoice_lines').delete().eq('company_id', companyId).eq('invoice_id', id)).error);
  } else {
    const { data, error } = await tx.from('ap_invoices').insert({
      company_id: companyId, invoice_number: no, supplier_id: supplier.id, supplier_invoice_ref: p.ref, invoice_date: p.day, due_date: null, currency: 'MYR', exchange_rate: 1,
      total_sen: sum, paid_sen: 0, status, notes: `${KINDS[p.kind].what}, ${p.ref.slice(3)}. Follows the Unit report's final.`,
      created_by: by.userId, posted_at: now, posted_by: by.name, provisional: false, owner_month: p.month, owner_kind: p.kind,
    }).select('id').single();
    fail('not saved', error);
    id = String(data.id);
  }
  const words = (l: InvoiceLine): string => `${names.get(l.unitId)}, ${p.ref}`;
  fail('lines not saved', (await tx.from('ap_invoice_lines').insert(lines.map((l, i) => ({
    company_id: companyId, invoice_id: id, line_no: i + 1, description: words(l), debit_account_code: account, amount_sen: l.amountSen, department: 'rental', unit_id: l.unitId, owner_statement_id: l.statementId,
  })))).error);
  const control = apControlOf(await resolveRoles(tx, companyId), supplier);
  const [entry] = await onUsersTeams(tx, companyId, [{
    docNo: no, entryDate: p.day, narration: `AP invoice ${no} — ${supplier.name ?? supplier.code} (${p.ref})`,
    lines: [
      ...lines.map((l): RuleLine => ({ accountCode: account, debitSen: l.amountSen, creditSen: 0, department: 'rental', unitId: l.unitId, notes: words(l) })),
      ...lines.map((l): RuleLine => ({ accountCode: control, debitSen: 0, creditSen: l.amountSen, partyType: 'SUPPLIER', partyCode: supplier.code, partyName: supplier.name, department: 'rental', unitId: l.unitId, notes: words(l) })),
    ],
  }]);
  await book(tx, companyId, 'API', entry!);
  return { id: id!, no, paidSen: paid, lines };
}

/** LM, R2R and STAY are entries and no bills: our fee on the units we only manage, and the rent from the tenants of the units
 *  we rent to let on (month-entries.ts); and what is moved between months by the nights guests stayed (stay-months.ts). */
export type Standing = {
  kind: OwnerKind | 'LM' | 'R2R' | 'STAY'; ref: string; day: string;
  /** none: nothing is owed; missing: not in the ledger yet; changed: the Unit report says otherwise now. */
  state: 'none' | 'missing' | 'changed' | 'recorded' | 'refused';
  invoice: { id: string; no: string; totalSen: number; paidSen: number; units: number } | null;
  units: number; totalSen: number; message: string | null;
};
export function standingOf(p: KindPlan): Standing {
  const same = p.sameInvoice && p.sameO2;
  return {
    kind: p.kind, ref: p.ref, day: p.day,
    state: p.refused ? 'refused' : same ? (p.want.length || p.wantO2 ? 'recorded' : 'none') : p.had || p.hadO2 ? 'changed' : 'missing',
    invoice: p.had ? { id: p.had.id, no: p.had.no, totalSen: total(p.had.lines), paidSen: p.had.paidSen, units: p.had.lines.length } : null,
    units: p.want.length, totalSen: total(p.want), message: p.refused,
  };
}
