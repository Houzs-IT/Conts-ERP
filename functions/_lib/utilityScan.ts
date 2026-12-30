import { type Env, all, one, run, audit, nowIso, transaction } from './db';
import { numericDay } from './format';
import { CHARGE_TO } from './expenses';
import { closedMonthsFor, lateFromSetting } from './ownerLocks';
import { editNotices, o2Date } from './lockGuards';
import { quietly } from './stageLocks';
import { putInPlace, sentBackBill } from './utilityReplace';
import { unlinkRequest } from './utilityRequests';
import { chargeMonth, fromContract, mytMonth } from '../../src/lib/deductMonth';
import { contractSplit, type SplitContract } from '../../src/lib/utilitySplit';
import type { AccountMark, RecentBill } from '../../src/lib/utilityMatch';
import { replaceProblem, type SentBackBill } from '../../src/lib/utilityReplace';

/** Scanned utility bills (plan docs/superpowers/plans/2026-11-02-utility-bill-scan.md Task 4; spec
 *  docs/superpowers/specs/2026-10-27-utility-bills-design.md §5). The engine reads a page; this file holds what Property
 *  OS does with it: the accounts and recent bills a page is matched against, and recording the checked rows.
 *  Recording a row, in one transaction with the others:
 *    - the bill as an expense on its unit (its page as the receipt, the printed period kept), deducted on its own month's
 *      statement while that month is not closed (not final, Utilities not locked; chew 4 Dec 2026), even when scanned
 *      later; when it is closed, on the statement of the month it is scanned (a late bill: the owner workbook charged a
 *      bill when it came in and was paid, chew 30 Nov 2026), the first open one from there (deductMonth.ts chargeMonth);
 *      a bill from before the unit's contract on the statement of the month the contract starts, its owner lines too
 *      (deductMonth.ts fromContract);
 *    - a period crossing the contract's start or end is split by days (FINANCE-SOP §3.10): the expense keeps the days
 *      inside, the days outside are the owner's alone as an O2 charge; a bill wholly outside is kept record-only;
 *    - "Owner paid this bill": the full amount back to the owner as an O2 credit (chew, 2 Nov 2026);
 *    - the account's marks, so next month's page matches by itself;
 *    - a bill on file already is refused, unless its payment request came back and the row names it (`replaces`): the page
 *      then takes that bill's place on the same request (owner, 30 Dec 2026; utilityReplace.ts).
 *  What the user typed or picked is what is saved: the model's figures are never re-applied. */
export const SCAN_KINDS = ['electricity', 'water', 'internet', 'sewerage'] as const;
export const KIND_LABEL: Record<string, string> = { electricity: 'Electricity', water: 'Water', internet: 'Internet', sewerage: 'Indah Water' };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const rm = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const lastDay = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const shortDate = (d: string) => numericDay(d.slice(0, 10));
const addMonths = (ym: string, n: number) => { const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };

export type ScanUnit = { id: string; label: string; ownerId: string | null; contracts: SplitContract[] };

/** Every unit (for the picker and the split preview) with its contracts, and every utility account with its marks. */
export async function scanContext(env: Env): Promise<{ units: ScanUnit[]; accounts: AccountMark[] }> {
  const [units, contracts, accounts] = await Promise.all([
    all<{ id: string; label: string; owner_id: string | null }>(env, `
      SELECT u.id, p.name || ' ' || COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS label, u.owner_id FROM units u JOIN properties p ON p.id = u.property_id
      WHERE u.parent_unit_id IS NULL ORDER BY p.name, u.unit_number`),
    all<{ unit_id: string; owner_id: string; starts_on: string | null; ends_on: string | null }>(env, `
      SELECT unit_id, owner_id, starts_on, ends_on FROM owner_contracts WHERE unit_id IS NOT NULL AND starts_on IS NOT NULL`),
    all<{ id: string; unit_id: string; kind: string; account_no: string | null; deposit_sen: number | null; building: string | null; owner_name: string | null; last_meter_reading: number | null; pattern: string | null }>(env, `
      SELECT a.id, a.unit_id, a.kind, a.account_no, m.deposit_sen, coalesce(m.building_text, p.name) AS building,
             coalesce(m.owner_name, o.legal_name, o.display_name) AS owner_name, m.last_meter_reading, m.account_no_pattern AS pattern
      FROM unit_utility_accounts a JOIN units u ON u.id = a.unit_id JOIN properties p ON p.id = u.property_id
      LEFT JOIN owners o ON o.id = u.owner_id LEFT JOIN utility_account_marks m ON m.account_id = a.id`),
  ]);
  const byUnit = new Map<string, SplitContract[]>();
  for (const c of contracts) {
    const l = byUnit.get(c.unit_id) ?? [];
    l.push({ startsOn: c.starts_on!.slice(0, 10), endsOn: c.ends_on ? c.ends_on.slice(0, 10) : null, ownerId: c.owner_id });
    byUnit.set(c.unit_id, l);
  }
  return {
    units: units.map(u => ({ id: u.id, label: u.label, ownerId: u.owner_id, contracts: byUnit.get(u.id) ?? [] })),
    /* An account whose own number is empty is matched on the pattern its bills showed. */
    accounts: accounts.map(a => ({
      accountId: a.id, unitId: a.unit_id, kind: a.kind, accountNo: a.account_no || a.pattern || null, depositSen: a.deposit_sen == null ? null : Number(a.deposit_sen),
      building: a.building, ownerName: a.owner_name, lastMeterReading: a.last_meter_reading == null ? null : Number(a.last_meter_reading),
    })),
  };
}

/** Utility bills recorded from three months before `month` to the month after it, for the guards (already recorded, unusual). */
export async function recentBills(env: Env, kind: string, month: string): Promise<RecentBill[]> {
  const rows = await all<{ unit_id: string; category: string; incurred_on: string; amount: number }>(env, `
    SELECT unit_id, category, incurred_on, amount FROM expenses WHERE category = ? AND incurred_on >= ? AND incurred_on < ?`,
    kind, `${addMonths(month, -3)}-01`, `${addMonths(month, 2)}-01`);
  return rows.map(r => ({ unitId: r.unit_id, kind: r.category, billMonth: String(r.incurred_on).slice(0, 7), amountSen: Number(r.amount) }));
}

export type RecordRow = {
  scanId: string; unitId: string; accountId?: string | null; kind: string; billMonth: string;
  periodFrom?: string | null; periodTo?: string | null; amountSen: number; chargeTo?: string; ownerPaid?: boolean;
  /** The day the bill must be paid by, as printed (chew, 18 Nov 2026). */
  dueDate?: string | null;
  /** A part the owner bears alone whatever the dates (a previous balance, say), set by hand (chew, 19 Nov 2026: scanned
   *  bills must still take a hand edit). The rest of the bill is split by days at the contract as when it is left out. */
  ownerPartSen?: number | null;
  /** The bill split with other units (chew, 25 Nov 2026): each a part of the amount on its own unit, deducted from that
   *  unit's owner or not (chargeTo), paid by that owner or not (ownerPaid), with that owner's own part. Amount is the
   *  whole bill; what the shares leave is this row's unit's part. */
  shares?: BillShare[] | null;
  /** The bill on file this page replaces (SentBackBill.id), named only once the screen has said so. With no chargeTo it
   *  stays with whoever bore the old one. */
  replaces?: string | null;
};
export type BillShare = { unitId: string; amountSen: number; chargeTo?: string; ownerPaid?: boolean; ownerPartSen?: number | null };
export type RecordResult =
  | { ok: true; recorded: number; alreadyDone: number; rolled: { scanId: string; deductMonth: string }[]; ownerLines: number; notSplit: string[];
      toPay: { provider: string; count: number; amountSen: number; scanIds: string[] }[];
      /** The pages that took a sent back bill's place, and what is said when a locked month keeps the old figure. */
      replaced: string[]; notices: string[] }
  | { ok: false; status: number; code: string; message: string; fields?: Record<string, string>; replaces?: SentBackBill | null };

type ScanRow = { id: string; batch_id: string; document_id: string; read: Record<string, unknown>; expense_id: string | null };

export async function recordScannedBills(env: Env, session: { userId: string; fullName?: string }, batchId: string, rows: RecordRow[]): Promise<RecordResult> {
  const bad = (scanId: string, message: string): RecordResult => ({ ok: false, status: 422, code: 'VALIDATION', message, fields: { [scanId]: message } });
  if (!batchId || !rows.length) return { ok: false, status: 422, code: 'VALIDATION', message: 'Tick the bills to record.' };
  if (rows.length > 300) return { ok: false, status: 422, code: 'VALIDATION', message: 'Record up to 300 bills at a time.' };
  for (const r of rows) {
    if (!SCAN_KINDS.includes(r.kind as (typeof SCAN_KINDS)[number])) return bad(r.scanId, 'Pick the kind of bill.');
    if (!MONTH.test(String(r.billMonth))) return bad(r.scanId, 'Enter the bill month.');
    if (!Number.isInteger(r.amountSen) || r.amountSen <= 0) return bad(r.scanId, 'Enter the amount.');
    if (!r.unitId) return bad(r.scanId, 'Pick the unit');
    if ((r.periodFrom && !DATE.test(r.periodFrom)) || (r.periodTo && !DATE.test(r.periodTo)) || (!!r.periodFrom !== !!r.periodTo)) return bad(r.scanId, 'Enter both dates of the period, or neither.');
    if (r.periodFrom && r.periodTo && r.periodTo < r.periodFrom) return bad(r.scanId, 'The period ends before it starts.');
    if (r.dueDate && !DATE.test(r.dueDate)) return bad(r.scanId, 'Enter the due date as a date.');
    if (r.chargeTo !== undefined && !CHARGE_TO.includes(r.chargeTo)) return bad(r.scanId, 'Choose who pays the bill.');
    if (r.ownerPartSen != null && (!Number.isInteger(r.ownerPartSen) || r.ownerPartSen < 0 || r.ownerPartSen > r.amountSen)) return bad(r.scanId, "The owner's own part is more than the bill. If the bill has a previous balance, put the whole bill, balance included, in Amount.");
    if (r.ownerPartSen && (r.chargeTo ?? 'owner') !== 'owner') return bad(r.scanId, "Only a bill the owner shares can have an owner's own part.");
    const shares = r.shares ?? [];
    if (shares.length > 10) return bad(r.scanId, 'Split a bill into up to 11 units.');
    const shared = shares.reduce((n, x) => n + Number(x.amountSen), 0);
    for (const x of shares) {
      if (!x.unitId) return bad(r.scanId, 'Pick the unit of each part.');
      if (!Number.isInteger(x.amountSen) || x.amountSen <= 0) return bad(r.scanId, 'Enter the amount of each part.');
      if (x.chargeTo !== undefined && !CHARGE_TO.includes(x.chargeTo)) return bad(r.scanId, 'Choose who pays each part.');
      if (x.ownerPartSen != null && (!Number.isInteger(x.ownerPartSen) || x.ownerPartSen < 0 || x.ownerPartSen > x.amountSen)) return bad(r.scanId, "A part's owner's own part is more than the part.");
      if (x.ownerPartSen && (x.chargeTo ?? 'owner') !== 'owner') return bad(r.scanId, "Only a part the owner shares can have an owner's own part.");
    }
    if (shares.length && shared >= r.amountSen) return bad(r.scanId, "The parts for the other units come to the whole bill or more: leave this unit's part.");
    const units = [r.unitId, ...shares.map(x => x.unitId)];
    if (new Set(units).size !== units.length) return bad(r.scanId, 'A unit is in the split twice.');
    if (shares.length && r.ownerPartSen != null && r.ownerPartSen > r.amountSen - shared) return bad(r.scanId, "The owner's own part is more than this unit's part.");
  }
  if (new Set(rows.map(r => r.scanId)).size !== rows.length) return { ok: false, status: 422, code: 'VALIDATION', message: 'A page is in the list twice.' };
  /* One bill per account and month; a unit with two meters of a kind has an account for each (pages name theirs). */
  const keyOf = (r: RecordRow) => `${r.unitId}|${r.kind}|${r.billMonth}|${r.accountId ?? ''}`;
  const dup = rows.find((r, i) => rows.findIndex(x => keyOf(x) === keyOf(r)) !== i);
  if (dup) return bad(dup.scanId, 'Two pages are the same account and month.');
  const sameOld = rows.find((r, i) => r.replaces && rows.findIndex(x => x.replaces === r.replaces) !== i);
  if (sameOld) return bad(sameOld.scanId, 'Two pages replace the same bill.');

  const ctx = await scanContext(env);
  const unitOf = new Map(ctx.units.map(u => [u.id, u]));
  const missing = rows.find(r => !unitOf.has(r.unitId) || (r.shares ?? []).some(x => !unitOf.has(x.unitId)));
  if (missing) return bad(missing.scanId, 'That unit was not found.');
  // A bill month that is final, or whose utilities are locked (Unit report locks), goes on the next open month.
  const finals = await closedMonthsFor(env, [...new Set(rows.flatMap(r => [r.unitId, ...(r.shares ?? []).map(x => x.unitId)]))], rows.map(r => r.billMonth).sort()[0], 'utilities');
  const now = nowIso();
  /* A bill stays in its own month while that month is not closed; one whose month is closed is charged in the month it
     is scanned (chew, 4 Dec and 30 Nov 2026; deductMonth.ts chargeMonth). October 2026 and earlier, paid from the owner
     workbook (settings report.lateFrom), count as closed. */
  const recordedMonth = mytMonth();
  const lateFrom = await lateFromSetting(env);
  const rolled: { scanId: string; deductMonth: string }[] = [], notSplit: string[] = [];
  let ownerLines = 0, alreadyDone = 0;
  const replaced: { scanId: string; unitId: string; before: string | null; after: string | null }[] = [];

  try {
    await transaction(env, async tx => {
      const scans = await all<ScanRow>(tx, `SELECT id, batch_id, document_id, read, expense_id FROM utility_bill_scans
        WHERE batch_id = ? AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) FOR UPDATE`, batchId, JSON.stringify(rows.map(r => r.scanId)));
      const scanOf = new Map(scans.map(s => [s.id, s]));
      for (const r of rows) {
        const scan = scanOf.get(r.scanId);
        if (!scan) throw new Refused(r.scanId, 'This page was not found in the scan. Scan it again.');
        /* Recorded by an earlier press whose answer never came back: nothing is written again, and the save still
           lists it for finance (toPay), so the payment request can go out. */
        if (scan.expense_id) { alreadyDone++; continue; }
        const read = (typeof scan.read === 'string' ? JSON.parse(scan.read) : scan.read) as Record<string, unknown>;

        /* The account: the one picked, else the unit's account of this kind, else a new one named from the page. */
        let account = r.accountId
          ? await one<{ id: string; account_no: string; provider: string | null }>(tx, 'SELECT id, account_no, provider FROM unit_utility_accounts WHERE id = ? AND unit_id = ? AND kind = ?', r.accountId, r.unitId, r.kind)
          : await one<{ id: string; account_no: string; provider: string | null }>(tx, 'SELECT id, account_no, provider FROM unit_utility_accounts WHERE unit_id = ? AND kind = ? ORDER BY created_at LIMIT 1', r.unitId, r.kind);
        if (r.accountId && !account) throw new Refused(r.scanId, "That account is not this unit's.");
        /* Two people recording the same bill at once: the second waits here and then sees the first one's bill. A named
           account is checked on its own number, so a unit's second meter takes its own bill for the month. */
        await run(tx, 'SELECT pg_advisory_xact_lock(hashtext(?))', `utility-bill|${r.unitId}|${r.kind}|${r.billMonth}`);
        const there = r.accountId
          ? await one<{ deduct_month: string }>(tx, `SELECT deduct_month FROM expenses WHERE unit_id = ? AND category = ? AND reference = ? AND incurred_on >= ? AND incurred_on <= ?`,
            r.unitId, r.kind, account!.account_no, `${r.billMonth}-01`, lastDay(r.billMonth))
          : await one<{ deduct_month: string }>(tx, `SELECT deduct_month FROM expenses WHERE unit_id = ? AND category = ? AND incurred_on >= ? AND incurred_on <= ?`,
            r.unitId, r.kind, `${r.billMonth}-01`, lastDay(r.billMonth));
        /* On file already. Only a bill whose payment request came back is replaced, and only when the row names it: the
           refusal carries that bill, so the screen can say what the page would replace. */
        const old = there ? await sentBackBill(tx, r) : null;
        if (there && (!old || r.replaces !== old.id)) throw new Refused(r.scanId, 'Already recorded', old);
        const cannot = old && replaceProblem(old, r);
        if (cannot) throw new Refused(r.scanId, cannot, old);
        /* Who bears it: as the row says, else as before when it replaces a bill, else the owner. */
        const payer = r.chargeTo ?? old?.chargeTo ?? 'owner';
        if (r.ownerPartSen && payer !== 'owner') throw new Refused(r.scanId, "Only a bill the owner shares can have an owner's own part.", old);
        if (old && !r.accountId) {
          account = await one<{ id: string; account_no: string; provider: string | null }>(tx, `SELECT a.id, a.account_no, a.provider FROM expenses e
            JOIN unit_utility_accounts a ON a.unit_id = e.unit_id AND a.kind = e.category AND a.account_no = e.reference WHERE e.id = ? LIMIT 1`, old.id) ?? account;
        }
        /* The provider the page names only when the kind was not corrected by hand; else the account's, else the kind. */
        const provider = (read.kind === r.kind && typeof read.provider === 'string' && read.provider.trim()) || account?.provider || KIND_LABEL[r.kind];
        if (!account) {
          const code = (await one<{ code: string }>(tx, `SELECT coalesce(nullif(u.unit_code, ''), u.unit_number) AS code FROM units u WHERE u.id = ?`, r.unitId))?.code ?? r.unitId.slice(0, 8);
          const printed = (typeof read.accountNoFull === 'string' && read.accountNoFull) || (typeof read.accountNoVisible === 'string' && read.accountNoVisible) || '';
          /* Never an empty number: the Utility bills screen reads an empty one as "recorded elsewhere". */
          const accountNo = printed || `${r.kind.toUpperCase()}-${code}`;
          const id = crypto.randomUUID();
          await run(tx, `INSERT INTO unit_utility_accounts (id, unit_id, kind, account_no, provider, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Added by a bill scan', ?, ?)`,
            id, r.unitId, r.kind, accountNo, provider, now, now);
          account = { id, account_no: accountNo, provider };
        }

        /* One part per unit (chew, 25 Nov 2026: one bill for two units): this row's unit takes what the shares leave; each
           part is a bill of its own on its unit, deducted from its owner or not and paid back to its owner or not. */
        const shares = r.shares ?? [];
        const sharedSen = shares.reduce((n, x) => n + x.amountSen, 0);
        const parts: Array<BillShare & { main: boolean }> = [
          { unitId: r.unitId, amountSen: r.amountSen - sharedSen, chargeTo: payer, ownerPaid: r.ownerPaid, ownerPartSen: r.ownerPartSen, main: true },
          ...shares.map(x => ({ ...x, main: false })),
        ];
        const label = `${KIND_LABEL[r.kind]} ${monthName(r.billMonth)}${provider ? ` (${provider})` : ''}`;
        const others = (unitId: string) => parts.filter(x => x.unitId !== unitId).map(x => unitOf.get(x.unitId)?.label ?? x.unitId).join(', ');
        let expenseId = '';
        let payableSen = 0;
        for (const part of parts) {
          if (!part.main) {
            /* A part on another unit: that unit's bill for the month on this account, unless it has one already. */
            await run(tx, 'SELECT pg_advisory_xact_lock(hashtext(?))', `utility-bill|${part.unitId}|${r.kind}|${r.billMonth}`);
            const thereToo = await one(tx, `SELECT 1 AS x FROM expenses WHERE unit_id = ? AND category = ? AND reference = ? AND incurred_on >= ? AND incurred_on <= ?`,
              part.unitId, r.kind, account.account_no, `${r.billMonth}-01`, lastDay(r.billMonth));
            if (thereToo) throw new Refused(r.scanId, `${unitOf.get(part.unitId)?.label ?? 'A unit'} already has this bill for the month`);
          }
          const unit = unitOf.get(part.unitId)!;
          let deductMonth = chargeMonth(fromContract(r.billMonth, unit.contracts), recordedMonth, finals.get(part.unitId) ?? new Set(), lateFrom);
          /* The owner's own part: what is typed (a previous balance, say) is the owner's whole; the rest of the part is
             split by days at the contract as ever (chew, 19 Nov 2026: R-16-22's typed arrears had stopped the 29 days
             before its contract from counting). Nothing typed: only the days outside the contract. */
          const typed = part.ownerPartSen != null ? part.ownerPartSen : 0;
          const split = r.periodFrom && r.periodTo ? contractSplit({ from: r.periodFrom, to: r.periodTo }, part.amountSen - typed, unit.contracts) : { kind: 'none' as const };
          if (split.kind === 'two-contracts' && part.main) notSplit.push(r.scanId);
          const own = typed + (split.kind === 'split' ? split.outsideSen : 0);
          const inside = part.amountSen - own;
          const shareNote = shares.length ? `, ${rm(part.amountSen)} of a ${rm(r.amountSen)} bill shared with ${others(part.unitId)}` : '';
          const id = part.main && old ? old.id : crypto.randomUUID();
          if (part.main) expenseId = id;
          if (!part.ownerPaid) payableSen += part.amountSen;
          const description = (split.kind === 'split' && inside > 0 ? `${label}, ${split.insideDays} of ${split.totalDays} days in the contract` : label) + shareNote;
          const amountSen = inside > 0 ? inside : part.amountSen;
          if (part.main && old) {
            /* The old bill's place, in the month that bill is deducted in: its request, and what a lock kept of it, follow it. */
            deductMonth = await putInPlace(tx, id, { description, amountSen, recordOnly: inside <= 0, accountNo: account.account_no, chargeTo: payer, documentId: scan.document_id,
              periodFrom: r.periodFrom ?? null, periodTo: r.periodTo ?? null, ownerPaid: !!part.ownerPaid });
            replaced.push({ scanId: r.scanId, unitId: r.unitId, before: old.chargeTo === 'owner' ? there!.deduct_month : null, after: payer === 'owner' ? deductMonth : null });
            await audit(tx, { actorId: session.userId, actorLabel: session.fullName ?? '', action: 'expense.utility_bill_replaced', entityTable: 'expenses', entityId: id,
              before: { bill: old.amountSen, chargeTo: old.chargeTo, request: old.requestNo, status: old.status, reason: old.reason },
              after: { bill: r.amountSen, chargeTo: payer, ownerPaid: !!part.ownerPaid, scanId: r.scanId, documentId: scan.document_id } });
          } else {
            await run(tx, `INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, rolled, record_only, reference, charge_to,
                receipt_document_id, period_from, period_to, created_by, created_at, owner_paid, split_of)
              VALUES (?, ?, ?, ?, ?, 'MYR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              id, part.unitId, r.kind, description, amountSen, lastDay(r.billMonth), deductMonth, deductMonth !== r.billMonth, inside <= 0,
              account.account_no, part.chargeTo ?? 'owner', scan.document_id, r.periodFrom ?? null, r.periodTo ?? null, session.userId, now, !!part.ownerPaid,
              part.main ? null : expenseId);
          }
          if (part.main && deductMonth !== r.billMonth) rolled.push({ scanId: r.scanId, deductMonth });

          /* The owner lines go on the unit's owner: the same owner whose statement carries the bill. */
          const owner = unit.ownerId ?? (split.kind === 'split' ? split.ownerId : null);
          /* source stays 'manual' (its CHECK allows manual or owner_workbook, and production SQL never drops a constraint);
             expense_id is what marks a line as a scanned bill's. */
          const adjust = async (amount: number, description: string) => {
            if (!owner) throw new Refused(r.scanId, `${unit.label ?? 'This unit'} has no owner to put the owner line on.`);
            await run(tx, `INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, expense_id, created_by, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 'manual', ?, ?, ?, ?)`,
              crypto.randomUUID(), owner, part.unitId, amount > 0 ? 'credit' : 'charge', amount, description, (await o2Date(tx, owner, part.unitId, `${deductMonth}-01`)).occurredOn, account!.account_no, id, session.userId, now, now);
            ownerLines++;
          };
          if (typed > 0) await adjust(-typed, `${label}: the owner's own part`);
          if (split.kind === 'split' && split.outsideSen > 0) {
            await adjust(-split.outsideSen, `${KIND_LABEL[r.kind]} ${shortDate(r.periodFrom!)}–${shortDate(r.periodTo!)}: ${split.outsideDays} of ${split.totalDays} days outside the contract`);
          }
          if (part.ownerPaid) await adjust(part.amountSen, `${label}${shareNote ? `, this unit's ${rm(part.amountSen)}` : ''}, paid by the owner`);
          if (!part.main) await run(tx, 'UPDATE documents SET unit_id = coalesce(unit_id, ?) WHERE id = ?', part.unitId, scan.document_id);
        }
        /* Its owner paid it after all: nothing is left for the company to pay, so the bill comes off its request. */
        if (old && payableSen === 0) await unlinkRequest(tx, [old.id]);

        const meter = typeof read.meterCurrent === 'number' ? read.meterCurrent : null;
        await run(tx, `INSERT INTO utility_account_marks (account_id, account_no_pattern, deposit_sen, building_text, owner_name, last_meter_reading, last_bill_month, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (account_id) DO UPDATE SET
            account_no_pattern = coalesce(excluded.account_no_pattern, utility_account_marks.account_no_pattern),
            deposit_sen = coalesce(excluded.deposit_sen, utility_account_marks.deposit_sen),
            building_text = coalesce(excluded.building_text, utility_account_marks.building_text),
            owner_name = coalesce(excluded.owner_name, utility_account_marks.owner_name),
            last_meter_reading = CASE WHEN excluded.last_bill_month >= coalesce(utility_account_marks.last_bill_month, '') THEN coalesce(excluded.last_meter_reading, utility_account_marks.last_meter_reading) ELSE utility_account_marks.last_meter_reading END,
            last_bill_month = greatest(excluded.last_bill_month, utility_account_marks.last_bill_month),
            updated_at = excluded.updated_at`,
          account.id, (read.accountNoVisible as string | null) ?? (read.accountNoFull as string | null) ?? null,
          typeof read.depositSen === 'number' ? read.depositSen : null, (read.buildingName as string | null) ?? null, (read.ownerName as string | null) ?? null,
          meter, r.billMonth, now);
        /* Owner paid: every part's owner paid it, so the company pays the provider nothing; a split page the company pays
           only the parts their owners did not (payable_sen). */
        await run(tx, `UPDATE utility_bill_scans SET expense_id = ?, owner_paid = ?, bill_sen = ?, payable_sen = ?, provider = ?, account_no = ?, due_date = ?::date WHERE id = ?`,
          expenseId, payableSen === 0, r.amountSen, shares.length ? payableSen : null, provider, account.account_no, r.dueDate || null, r.scanId);
        /* The page was uploaded before anyone knew its unit; it is that unit's receipt now. */
        await run(tx, 'UPDATE documents SET unit_id = ? WHERE id = ? AND unit_id IS NULL', r.unitId, scan.document_id);
      }
      await audit(tx, { actorId: session.userId, actorLabel: session.fullName ?? '', action: 'expense.utility_scan', entityTable: 'expenses', entityId: batchId,
        after: { batchId, recorded: rows.length - alreadyDone, alreadyDone, replaced: replaced.length, rolled: rolled.length, ownerLines, notSplit } });
    });
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: 409, code: e.message === 'Already recorded' ? 'ALREADY_RECORDED' : 'REFUSED', message: e.message, fields: { [e.scanId]: e.message }, replaces: e.replaces };
    throw e;
  }
  /* One payment request per bill (chew, 18 Nov 2026), so finance pays and files each on its own, by its due date. */
  const toPay = (await billsToPay(env, batchId, rows.map(r => r.scanId)))
    .flatMap(g => g.bills.map((x, i) => ({ provider: g.provider, count: 1, amountSen: x.amountSen, scanIds: [g.scanIds[i]!] })));
  /* A replaced bill in a month whose utilities are locked: that month keeps the old figure and the difference goes on. */
  const at = (unitId: string, deductMonth: string | null) => (deductMonth ? { unitId, deductMonth, stage: 'utilities' as const } : null);
  const said = await quietly(() => Promise.all(replaced.map(x => editNotices(env, at(x.unitId, x.before), at(x.unitId, x.after)))), []);
  return { ok: true, recorded: rows.length - alreadyDone, alreadyDone, rolled, ownerLines, notSplit, toPay,
    replaced: replaced.map(x => x.scanId), notices: said.filter((x): x is string => !!x) };
}

class Refused extends Error { constructor(public scanId: string, message: string, public replaces: SentBackBill | null = null) { super(message); } }

/** The bills of one save (`scanIds`) the company pays (not ticked "Owner paid"), by provider, for the payment requests. */
export async function billsToPay(env: Env, batchId: string, scanIds: string[], provider?: string): Promise<{ provider: string; scanIds: string[]; expenseIds: string[]; bills: { unitId: string; kind: string; billMonth: string; billDate: string | null; dueDate: string | null; accountNo: string | null; amountSen: number }[] }[]> {
  const rows = await all<{ id: string; expense_id: string; provider: string; unit_id: string; category: string; incurred_on: string; bill_date: string | null; due_date: string | null; account_no: string | null; bill_sen: number; parts: string[] | string }>(env, `
    SELECT s.id, s.expense_id, s.provider, e.unit_id, e.category, e.incurred_on, left(e.incurred_on::text, 10) AS bill_date, left(s.due_date::text, 10) AS due_date, s.account_no,
      coalesce(s.payable_sen, s.bill_sen) AS bill_sen,
      coalesce((SELECT json_agg(x.id) FROM expenses x WHERE x.split_of = s.expense_id), '[]') AS parts
    FROM utility_bill_scans s JOIN expenses e ON e.id = s.expense_id
    WHERE s.batch_id = ? AND NOT s.owner_paid AND s.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
    ORDER BY s.provider, e.incurred_on, e.unit_id`, batchId, JSON.stringify(scanIds));
  const out = new Map<string, { scanIds: string[]; expenseIds: string[]; bills: { unitId: string; kind: string; billMonth: string; billDate: string | null; dueDate: string | null; accountNo: string | null; amountSen: number }[] }>();
  for (const r of rows) {
    if (provider && r.provider !== provider) continue;
    const g = out.get(r.provider) ?? { scanIds: [], expenseIds: [], bills: [] };
    g.scanIds.push(r.id);
    g.expenseIds.push(r.expense_id);
    /* The parts split to other units go on the same request: the provider is paid once for the page. */
    const parts = (typeof r.parts === 'string' ? JSON.parse(r.parts) : r.parts) as string[];
    g.expenseIds.push(...parts);
    g.bills.push({ unitId: r.unit_id, kind: r.category, billMonth: String(r.incurred_on).slice(0, 7), billDate: r.bill_date ?? null, dueDate: r.due_date ?? null, accountNo: r.account_no, amountSen: Number(r.bill_sen) });
    out.set(r.provider, g);
  }
  return [...out].map(([p, g]) => ({ provider: p, ...g }));
}
