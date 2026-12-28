import { type Env, all, one, run, json, fail, audit, nowIso, transaction } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { CHARGE_TO, contractDaysFor, finalMonthsFor } from '../../_lib/expenses';
import { closedMonthsFor } from '../../_lib/ownerLocks';
import { firstOpenMonth, fromContract } from '../../../src/lib/deductMonth';
import { receiptRequired, RECEIPT_REQUIRED } from '../../../src/lib/receipts';
import { billsToRequest, ownerPaidCredit, RETURNED } from '../../_lib/utilityRequests';

/** Monthly utility bills by account number: one row per unit utility account (unit_utility_accounts), with what is
 *  already recorded for the month, so a month's TNB, water, Wi-Fi and Indah Water bills go in from one screen.
 *  Account kind -> expense category: electricity, water, internet, sewerage (Indah Water). Gas is not a statement row. */
const KINDS = ['electricity', 'water', 'internet', 'sewerage'];
const KIND_LABEL: Record<string, string> = { electricity: 'Electricity', water: 'Water', internet: 'Internet', sewerage: 'Indah Water' };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const nextMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

/** GET /api/expenses/utilities?month=YYYY-MM[&ownerId=|&unitId=]
 *  Also lists the units in scope with no account number on file at all, so the screen can offer to add one, and
 *  `rollsTo`: for each unit whose contract starts after the month, whose owner statement for it is already final, or whose
 *  deductions for it are locked (owner statement close), the month a new bill will be deducted in instead; `rollsWhy`
 *  says which. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Utility bills are entered by finance and management.', 403);
  const url = new URL(request.url);
  const month = url.searchParams.get('month') ?? '';
  if (!MONTH.test(month)) return fail('VALIDATION', 'Month must look like 2026-09.', 422);
  const ownerId = url.searchParams.get('ownerId'), unitId = url.searchParams.get('unitId');

  const rows = await all<any>(env, `
    SELECT a.id, a.unit_id, a.kind, a.account_no, a.provider, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name, e.id AS expense_id, e.amount, e.charge_to, e.reference AS e_ref, e.receipt_document_id, e.deduct_month, e.rolled, e.record_only,
           e.owner_paid, e.payment_request_no, r.status AS request_status, r.reason AS request_reason,
           EXISTS (SELECT 1 FROM utility_bill_scans s WHERE s.expense_id = e.id AND (coalesce(e.record_only, false) OR s.bill_sen <> e.amount)) AS split_scan
    FROM unit_utility_accounts a JOIN units u ON u.id = a.unit_id JOIN properties p ON p.id = u.property_id
    LEFT JOIN LATERAL (SELECT x.id, x.amount, x.charge_to, x.reference, x.receipt_document_id, x.deduct_month, x.rolled, x.record_only, x.owner_paid, x.payment_request_no, x.payment_request_id FROM expenses x WHERE x.unit_id = a.unit_id AND x.category = a.kind
                       AND (x.reference = a.account_no OR x.reference IS NULL OR x.reference = '')
                       AND x.incurred_on >= ? AND x.incurred_on < ? ORDER BY (x.reference = a.account_no) DESC NULLS LAST, x.created_at DESC LIMIT 1) e ON true
    LEFT JOIN utility_payment_requests() r ON r.id = e.payment_request_id -- migrations 0220, 0327
    WHERE a.kind IN ('electricity','water','internet','sewerage') ${ownerId ? 'AND u.owner_id = ?' : ''} ${unitId ? 'AND u.id = ?' : ''}
    ORDER BY p.name, u.unit_number, a.kind`,
    `${month}-01`, `${nextMonth(month)}-01`,
    ...(ownerId ? [ownerId] : []), ...(unitId ? [unitId] : []));
  const bare = await all<any>(env, `
    SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name FROM units u JOIN properties p ON p.id = u.property_id
    WHERE u.parent_unit_id IS NULL ${ownerId ? 'AND u.owner_id = ?' : ''} ${unitId ? 'AND u.id = ?' : ''}
      AND NOT EXISTS (SELECT 1 FROM unit_utility_accounts a WHERE a.unit_id = u.id AND a.kind IN ('electricity','water','internet','sewerage'))
    ORDER BY p.name, u.unit_number`,
    ...(ownerId ? [ownerId] : []), ...(unitId ? [unitId] : []));
  // What those units already have for the month, so a bill is not entered twice.
  const bareBills = bare.length ? await all<{ unit_id: string; category: string; amount: number; deduct_month: string; rolled: boolean; record_only: boolean }>(env, `
    SELECT unit_id, category, amount, deduct_month, rolled, record_only FROM expenses WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
      AND category IN ('electricity','water','internet','sewerage') AND incurred_on >= ? AND incurred_on < ?
    ORDER BY created_at`, JSON.stringify(bare.map(u => u.id)), `${month}-01`, `${nextMonth(month)}-01`) : [];
  const inScope = [...new Set([...rows.map(r => r.unit_id as string), ...bare.map(u => u.id as string)])];
  const [finals, closed, contracts] = await Promise.all([finalMonthsFor(env, inScope, month), closedMonthsFor(env, inScope, month, 'utilities'), contractDaysFor(env, inScope)]);
  const startsFrom = (unit: string) => fromContract(month, contracts.get(unit) ?? []);
  const rollsTo = Object.fromEntries(inScope.map(unit => [unit, firstOpenMonth(startsFrom(unit), closed.get(unit) ?? new Set())]).filter(([, m]) => m !== month));
  const rollsWhy = Object.fromEntries(Object.keys(rollsTo).map(unit => [unit, startsFrom(unit) !== month ? 'contract' : finals.get(unit)?.has(month) ? 'final' : 'locked']));
  return json({
    generatedAt: nowIso(), month, rollsTo, rollsWhy,
    unitsWithoutAccount: bare.map(u => ({
      unitId: u.id, unitLabel: `${u.property_name} ${u.unit_number}`,
      recorded: bareBills.filter(x => x.unit_id === u.id).map(x => ({ kind: x.category, kindLabel: KIND_LABEL[x.category], amount: Number(x.amount), deductMonth: x.deduct_month, rolled: !!x.rolled, recordOnly: !!x.record_only })),
    })),
    data: rows.map(r => ({
      accountId: r.id, unitId: r.unit_id, unitLabel: `${r.property_name} ${r.unit_number}`, kind: r.kind, kindLabel: KIND_LABEL[r.kind],
      accountNo: r.account_no, provider: r.provider, expenseId: r.expense_id, amount: r.amount == null ? null : Number(r.amount), chargeTo: r.charge_to ?? null,
      receiptDocumentId: r.receipt_document_id ?? null,
      // The statement that deducts it: a later month when the bill came after its own month was final.
      deductMonth: r.deduct_month ?? null, rolled: !!r.rolled, recordOnly: !!r.record_only,
      // "Owner paid this bill", and the payment request the bill went out on (then it is not replaced here, unless the
      // request came back: withdrawn, or rejected with its reason; chew, 13 Nov 2026).
      ownerPaid: !!r.owner_paid, paymentRequestNo: r.payment_request_no ?? null,
      paymentRequestStatus: r.request_status ?? null, paymentRequestReason: r.request_reason ?? null,
      // Scanned and split at the contract (or record only): shown as it is, never changed here (review, 13 Nov 2026).
      splitScan: !!r.split_scan,
      // A bill recorded some other way (the owner workbook import, Accounts payable) is shown but not replaced here.
      recordedElsewhere: !!r.expense_id && r.e_ref !== r.account_no,
    })),
  });
};

/** POST /api/expenses/utilities { month, date?, rows: [{ accountId, amount (sen), chargeTo?, receiptDocumentId? }] }
 *  A unit with no account number on file sends { unitId, kind } instead of accountId: its bill is recorded with no
 *  reference, once per unit, kind and month (a second one for the same month is refused as already recorded).
 *  Records each bill as an expense on the account's unit, dated the given day (default the month's last day), with
 *  the account number as its reference. A bill already recorded for that account and month is replaced, not doubled.
 *  A row with no amount is skipped. A bill for a month whose owner statement is already final is still recorded in that
 *  month and deducted on the next statement that is not (listed in `rolled` with that month), and one for a month before
 *  the unit's contract on the statement of the month it starts (deductMonth.ts fromContract); only replacing a bill
 *  that is already on a final statement is refused row by row (`locked`). A bill the owner pays needs its receipt: a
 *  new one, or the one already on the bill it replaces; without it nothing is saved. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Utility bills are entered by finance and management.', 403);
  const b = await request.json<any>().catch(() => null);
  const month = String(b?.month ?? '');
  if (!MONTH.test(month)) return fail('VALIDATION', 'Month must look like 2026-09.', 422, { month: 'Pick a month.' });
  const last = new Date(Date.parse(`${nextMonth(month)}-01T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const date = typeof b.date === 'string' && b.date.startsWith(month) && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : last;
  const rows: { accountId?: string; unitId?: string; kind?: string; amount: number; chargeTo?: string; receiptDocumentId?: string | null; ownerPaid?: boolean }[] = Array.isArray(b.rows) ? b.rows : [];
  const keyOf = (r: { accountId?: string; unitId?: string; kind?: string }) => r.accountId ?? `${r.unitId}:${r.kind}`;
  const bad = rows.find(r => r.amount != null && (!Number.isInteger(r.amount) || r.amount < 0));
  if (bad) return fail('VALIDATION', 'Amounts must be RM 0.00 or more.', 422, { [keyOf(bad)]: 'Check the amount.' });
  const entered = rows.filter(r => r.amount != null && r.amount > 0);
  if (entered.some(r => !r.accountId && (typeof r.unitId !== 'string' || !KINDS.includes(String(r.kind))))) return fail('VALIDATION', 'Pick the bill for each unit.', 422);
  const wanted = entered.filter(r => r.accountId);
  const loose = entered.filter(r => !r.accountId) as { unitId: string; kind: string; amount: number; chargeTo?: string; receiptDocumentId?: string | null; ownerPaid?: boolean }[];
  if (!entered.length) return fail('VALIDATION', 'Enter at least one bill.', 422);
  if (entered.some(r => r.chargeTo !== undefined && !CHARGE_TO.includes(r.chargeTo))) return fail('VALIDATION', 'Choose who pays each bill.', 422);

  const accounts = await all<any>(env, `
    SELECT a.id, a.unit_id, a.kind, a.account_no, a.provider FROM unit_utility_accounts a
    WHERE a.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(wanted.map(r => r.accountId)));
  const byId = new Map(accounts.map(a => [a.id, a]));
  const from = `${month}-01`, to = `${nextMonth(month)}-01`;
  const picked = wanted.map(r => ({ r, a: byId.get(r.accountId!) })).filter(x => x.a && KINDS.includes(x.a.kind));
  // A unit-only bill is for a unit that exists and has no account of that kind (one with an account uses its line).
  const looseUnits = loose.length ? await all<{ id: string; has: boolean; kind: string }>(env, `
    SELECT u.id, x.kind, EXISTS (SELECT 1 FROM unit_utility_accounts a WHERE a.unit_id = u.id AND a.kind = x.kind) AS has
    FROM jsonb_to_recordset(?::text::jsonb) AS x(unit_id text, kind text) JOIN units u ON u.id = x.unit_id`,
    JSON.stringify(loose.map(r => ({ unit_id: r.unitId, kind: r.kind })))) : [];
  const looseOk = new Set(looseUnits.filter(x => !x.has).map(x => `${x.id}:${x.kind}`));
  const unitBills = loose.filter(r => looseOk.has(`${r.unitId}:${r.kind}`));
  const unitIds = [...new Set([...picked.map(x => x.a.unit_id as string), ...unitBills.map(r => r.unitId)])];
  const given = [...new Set([...picked.map(x => x.r.receiptDocumentId), ...unitBills.map(r => r.receiptDocumentId)].filter((x): x is string => typeof x === 'string' && !!x))];
  // Read once what each row is checked against: final months, bills recorded without an account number, receipts,
  // and for unit-only bills any bill of that kind already in the month.
  const [finals, contracts, blankRows, onFile, known, anyRows, current] = await Promise.all([
    closedMonthsFor(env, unitIds, month, 'utilities'),
    contractDaysFor(env, unitIds),
    unitIds.length ? all<{ unit_id: string; category: string }>(env, `
      SELECT DISTINCT unit_id, category FROM expenses WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
        AND (reference IS NULL OR reference = '') AND incurred_on >= ? AND incurred_on < ?`, JSON.stringify(unitIds), from, to) : Promise.resolve([]),
    // The receipt already on a bill this save replaces is kept unless a new one is given.
    unitIds.length ? all<{ unit_id: string; category: string; reference: string; receipt_document_id: string }>(env, `
      SELECT unit_id, category, reference, receipt_document_id FROM expenses WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
        AND receipt_document_id IS NOT NULL AND incurred_on >= ? AND incurred_on < ?`, JSON.stringify(unitIds), from, to) : Promise.resolve([]),
    given.length ? all<{ id: string }>(env, `SELECT id FROM documents WHERE kind = 'receipt' AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(given)) : Promise.resolve([]),
    unitBills.length ? all<{ unit_id: string; category: string }>(env, `
      SELECT DISTINCT unit_id, category FROM expenses WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
        AND incurred_on >= ? AND incurred_on < ?`, JSON.stringify(unitBills.map(r => r.unitId)), from, to) : Promise.resolve([]),
    // The bills this save would replace, and the statement each is deducted on.
    picked.length ? all<{ id: string; unit_id: string; category: string; reference: string; deduct_month: string; payment_request_id: string | null; payment_request_no: string | null;
      requested: boolean; request_status: string | null; amount: number; charge_to: string; owner_paid: boolean; record_only: boolean; scan_id: string | null; bill_sen: number | null; split: boolean; paid_at: string | null }>(env, `
      SELECT e.id, e.unit_id, e.category, e.reference, e.deduct_month, e.payment_request_id, e.payment_request_no, e.payment_request_id IS NOT NULL AS requested, r.status AS request_status, e.paid_at,
             e.amount, e.charge_to, e.owner_paid, coalesce(e.record_only, false) AS record_only, s.id AS scan_id, s.bill_sen,
             (e.split_of IS NOT NULL OR EXISTS (SELECT 1 FROM expenses x WHERE x.split_of = e.id)) AS split
      FROM expenses e LEFT JOIN utility_payment_requests() r ON r.id = e.payment_request_id LEFT JOIN utility_bill_scans s ON s.expense_id = e.id
      WHERE e.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND e.incurred_on >= ? AND e.incurred_on < ?`, JSON.stringify(unitIds), from, to) : Promise.resolve([]),
  ]);
  const finalFor = (unitId: string) => finals.get(unitId) ?? new Set<string>();
  const deduction = (unitId: string) => { const deductMonth = firstOpenMonth(fromContract(month, contracts.get(unitId) ?? []), finalFor(unitId)); return { deduct_month: deductMonth, rolled: deductMonth !== month }; };
  const onFinal = new Set(current.filter(x => finalFor(x.unit_id).has(x.deduct_month)).map(x => `${x.unit_id}|${x.category}|${x.reference}`));
  // A bill whose owner line an O2 lock keeps (owner statement close) is not replaced either: replacing deletes the line,
  // and the locked month's statement would print a line with nothing behind it.
  const keptLines = current.length ? new Set((await all<{ expense_id: string }>(env, `
    SELECT DISTINCT a.expense_id FROM owner_adjustments a WHERE a.expense_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
      AND EXISTS (SELECT 1 FROM owner_report_locks k WHERE k.stage = 'o2' AND k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', a.id)))`,
    JSON.stringify(current.map(x => x.id)))).map(r => r.expense_id)) : new Set<string>();
  const onKept = new Set(current.filter(x => keptLines.has(x.id)).map(x => `${x.unit_id}|${x.category}|${x.reference}`));
  // A bill split across units (chew, 25 Nov 2026) is not replaced from the month grid: it changes with Undo split.
  const onSplit = new Set(current.filter(x => x.split).map(x => `${x.unit_id}|${x.category}|${x.reference}`));
  // A bill already sent for payment is not replaced here: a new entry would pay it twice (chew, 5 Nov 2026; SOP 3.10).
  // Unless its request came back, withdrawn or rejected: the bill is fixed here and keeps the request, which goes to
  // finance again with "Send again" on Utility bills, not as a new request (chew, 13 Nov 2026).
  const keyOfBill = (x: { unit_id: string; category: string; reference: string }) => `${x.unit_id}|${x.category}|${x.reference}`;
  const cameBack = (x: { requested: boolean; request_status: string | null }) => x.requested && RETURNED.has(String(x.request_status ?? ''));
  const onRequest = new Set(current.filter(x => x.requested && !cameBack(x)).map(keyOfBill));
  const keptRequest = new Map(current.filter(cameBack).map(x => [keyOfBill(x), { id: x.payment_request_id, no: x.payment_request_no }]));
  // A bill the company has paid already ("Already paid", chew, 8 Dec 2026) keeps its paid day when it is fixed here, so
  // the new entry is not sent for payment either.
  const keptPaid = new Map(current.filter(x => !!x.paid_at).map(x => [keyOfBill(x), x.paid_at]));
  // Review, 13 Nov 2026. A scanned bill split at the contract (the share inside it here, the rest an owner line, the whole
  // bill on its scan) or kept record only is not replaced from this screen: a new entry would drop the split and the
  // owner line, and the request would ask for the share. A returned bill sent as it already is stays as it is. A scanned
  // whole bill is fixed here and its scan follows the new bill, at the new amount, so the request asks for that.
  const returned = new Map(current.filter(cameBack).map(x => [keyOfBill(x), x]));
  const splitScan = (x: { scan_id: string | null; bill_sen: number | null; amount: number; record_only: boolean }) =>
    !!x.scan_id && (x.record_only || (x.bill_sen != null && Number(x.bill_sen) !== Number(x.amount)));
  const asBefore = (r: { amount: number; chargeTo?: string; ownerPaid?: boolean; receiptDocumentId?: string | null }, x: { amount: number; charge_to: string; owner_paid: boolean }) =>
    r.amount === Number(x.amount) && (r.chargeTo ?? 'owner') === x.charge_to && (r.ownerPaid === true) === !!x.owner_paid && !r.receiptDocumentId;
  const keptReceipt = new Map(onFile.map(x => [`${x.unit_id}|${x.category}|${x.reference}`, x.receipt_document_id]));
  const knownReceipts = new Set(known.map(x => x.id));
  if (given.some(id => !knownReceipts.has(id))) return fail('VALIDATION', 'A receipt was not found. Upload it again.', 422);

  const blank = new Set(blankRows.map(x => `${x.unit_id}|${x.category}`));
  const saved: string[] = [], locked: string[] = [], elsewhere: string[] = [], requested: string[] = [], rolled: { key: string; deductMonth: string }[] = [], now = nowIso();
  const scanned: string[] = [], unchanged: string[] = [], followScans: { scanId: string; expenseId: string; amount: number }[] = [];
  // One bill per unit, kind and account number: a later row for the same account replaces an earlier one, as before.
  const bills = new Map<string, { id: string; unit_id: string; kind: string; description: string; amount: number; account_no: string; charge_to: string; receipt: string | null; accountId: string; deduct_month: string; rolled: boolean; owner_paid: boolean; payment_request_id: string | null; payment_request_no: string | null; paid_at: string | null }>();
  for (const { r, a } of picked) {
    if (onFinal.has(`${a.unit_id}|${a.kind}|${a.account_no}`) || onKept.has(`${a.unit_id}|${a.kind}|${a.account_no}`)) { locked.push(a.account_no); continue; }
    if (onSplit.has(`${a.unit_id}|${a.kind}|${a.account_no}`)) { scanned.push(a.account_no); continue; }
    if (onRequest.has(`${a.unit_id}|${a.kind}|${a.account_no}`)) { requested.push(a.account_no); continue; }
    if (blank.has(`${a.unit_id}|${a.kind}`)) { elsewhere.push(a.account_no); continue; }
    const back = returned.get(`${a.unit_id}|${a.kind}|${a.account_no}`);
    if (back && splitScan(back)) { scanned.push(a.account_no); continue; }
    if (back && asBefore(r, back)) { unchanged.push(a.account_no); continue; }
    const id = crypto.randomUUID();
    if (back?.scan_id) followScans.push({ scanId: back.scan_id, expenseId: id, amount: r.amount });
    bills.set(`${a.unit_id}|${a.kind}|${a.account_no}`, {
      id, unit_id: a.unit_id, kind: a.kind, description: `${KIND_LABEL[a.kind]} ${monthName(month)}${a.provider ? ` (${a.provider})` : ''}`,
      amount: r.amount, account_no: a.account_no, charge_to: r.chargeTo ?? 'owner',
      receipt: r.receiptDocumentId || keptReceipt.get(`${a.unit_id}|${a.kind}|${a.account_no}`) || null, accountId: a.id, ...deduction(a.unit_id),
      owner_paid: r.ownerPaid === true,
      payment_request_id: keptRequest.get(`${a.unit_id}|${a.kind}|${a.account_no}`)?.id ?? null,
      payment_request_no: keptRequest.get(`${a.unit_id}|${a.kind}|${a.account_no}`)?.no ?? null,
      paid_at: r.ownerPaid === true ? null : keptPaid.get(`${a.unit_id}|${a.kind}|${a.account_no}`) ?? null,
    });
    if (a.account_no === '') blank.add(`${a.unit_id}|${a.kind}`); // an empty account number reads as recorded elsewhere next time
    saved.push(id);
  }
  const already = new Set(anyRows.map(x => `${x.unit_id}:${x.category}`));
  const unitOut = new Map<string, { id: string; unit_id: string; kind: string; description: string; amount: number; charge_to: string; receipt: string | null; accountId: string; deduct_month: string; rolled: boolean; owner_paid: boolean }>();
  for (const r of unitBills) {
    const key = `${r.unitId}:${r.kind}`;
    if (already.has(key)) { elsewhere.push(key); continue; }
    if (!unitOut.has(key)) saved.push(key);
    unitOut.set(key, { id: crypto.randomUUID(), unit_id: r.unitId, kind: r.kind, description: `${KIND_LABEL[r.kind]} ${monthName(month)}`,
      amount: r.amount, charge_to: r.chargeTo ?? 'owner', receipt: r.receiptDocumentId || null, accountId: key, ...deduction(r.unitId), owner_paid: r.ownerPaid === true });
  }
  const rowsOut = [...bills.values()];
  const looseOut = [...unitOut.values()];
  for (const x of [...rowsOut, ...looseOut]) if (x.rolled) rolled.push({ key: x.accountId, deductMonth: x.deduct_month });
  const missing = Object.fromEntries([...rowsOut, ...looseOut].filter(x => receiptRequired(x.kind, x.charge_to) && !x.receipt).map(x => [x.accountId, RECEIPT_REQUIRED]));
  const nMissing = Object.keys(missing).length;
  if (nMissing) return fail('RECEIPT_REQUIRED', `${nMissing === 1 ? 'A bill the owner pays has' : `${nMissing} bills the owner pays have`} no receipt. Attach each one and save again.`, 422, missing);
  // "Owner paid this bill" gives the full bill back to the unit's owner as an O2 credit, as on Scan bills.
  const paidByOwner = [...rowsOut, ...looseOut].filter(x => x.owner_paid);
  const ownerOf = new Map<string, string | null>(paidByOwner.length ? (await all<{ id: string; owner_id: string | null }>(env, `SELECT id, owner_id FROM units WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
    JSON.stringify([...new Set(paidByOwner.map(x => x.unit_id))]))).map(u => [u.id, u.owner_id]) : []);
  const noOwner = paidByOwner.filter(x => !ownerOf.get(x.unit_id));
  if (noOwner.length) return fail('VALIDATION', 'A bill marked "Owner paid this bill" is on a unit with no owner.', 422, Object.fromEntries(noOwner.map(x => [x.accountId, 'This unit has no owner to give the bill back to.'])));
  const replaced = JSON.stringify(rowsOut.map(b => ({ unit_id: b.unit_id, kind: b.kind, account_no: b.account_no })));
  const replacedSql = `SELECT e.id FROM expenses e JOIN jsonb_to_recordset(?::text::jsonb) AS x(unit_id text, kind text, account_no text)
    ON e.unit_id = x.unit_id AND e.reference = x.account_no AND e.category = x.kind WHERE e.incurred_on >= ? AND e.incurred_on < ?`;
  // A scanned bill carries its owner lines (days outside the contract, paid by the owner): replacing the bill takes its
  // open lines with it; once one is on a statement the bill is not replaced here (plan 2026-11-02-utility-bill-scan).
  if (rowsOut.length && await one(env, `SELECT 1 AS x FROM owner_adjustments WHERE state <> 'open' AND expense_id IN (${replacedSql})`, replaced, from, to)) {
    return fail('LOCKED', 'A bill being replaced has an owner line already on a statement. Change it from the owner statement instead.', 409);
  }
  await transaction(env, async tx => {
    if (rowsOut.length) {
      await run(tx, `DELETE FROM owner_adjustments WHERE state = 'open' AND expense_id IN (${replacedSql})`, replaced, from, to);
      await run(tx, `DELETE FROM expenses e USING jsonb_to_recordset(?::text::jsonb) AS x(unit_id text, kind text, account_no text)
        WHERE e.unit_id = x.unit_id AND e.reference = x.account_no AND e.category = x.kind AND e.incurred_on >= ? AND e.incurred_on < ?`,
        JSON.stringify(rowsOut.map(b => ({ unit_id: b.unit_id, kind: b.kind, account_no: b.account_no }))), from, to);
      await run(tx, `
        INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, rolled, reference, charge_to, receipt_document_id, created_by, created_at, owner_paid, payment_request_id, payment_request_no, paid_at)
        SELECT x.id, x.unit_id, x.kind, x.description, x.amount, 'MYR', ?, x.deduct_month, x.rolled, x.account_no, x.charge_to, x.receipt, ?, ?, x.owner_paid, x.payment_request_id, x.payment_request_no, x.paid_at
        FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, unit_id text, kind text, description text, amount bigint, account_no text, charge_to text, receipt text, deduct_month text, rolled boolean, owner_paid boolean, payment_request_id text, payment_request_no text, paid_at text)`,
        date, session.userId, now, JSON.stringify(rowsOut));
    }
    // A scanned whole bill fixed here keeps its scan, at the new amount (the delete above let go of it).
    if (followScans.length) {
      await run(tx, `UPDATE utility_bill_scans s SET expense_id = x.expense_id, bill_sen = x.amount
        FROM jsonb_to_recordset(?::text::jsonb) AS x(scan_id text, expense_id text, amount integer) WHERE s.id = x.scan_id`,
        JSON.stringify(followScans.map(f => ({ scan_id: f.scanId, expense_id: f.expenseId, amount: f.amount }))));
    }
    if (looseOut.length) {
      await run(tx, `
        INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, rolled, reference, charge_to, receipt_document_id, created_by, created_at, owner_paid)
        SELECT x.id, x.unit_id, x.kind, x.description, x.amount, 'MYR', ?, x.deduct_month, x.rolled, NULL, x.charge_to, x.receipt, ?, ?, x.owner_paid
        FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, unit_id text, kind text, description text, amount bigint, charge_to text, receipt text, deduct_month text, rolled boolean, owner_paid boolean)`,
        date, session.userId, now, JSON.stringify(looseOut));
    }
    for (const x of paidByOwner) {
      await ownerPaidCredit(tx, { expenseId: x.id, unitId: x.unit_id, ownerId: ownerOf.get(x.unit_id)!, kind: x.kind, label: x.description, amountSen: x.amount,
        deductMonth: x.deduct_month, accountNo: (x as { account_no?: string }).account_no || null }, session.userId, now);
    }
    await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.utilities', entityTable: 'expenses', entityId: month, after: { month, saved: saved.length, locked: locked.length, recordedElsewhere: elsewhere.length, requested: requested.length, ownerPaid: paidByOwner.length, rolled, scanned: scanned.length, unchanged: unchanged.length } });
  });
  // What the company pays goes to finance next, one payment request per provider (POST .../utilities/payment-requests).
  const toPay = (await billsToRequest(env, [...rowsOut, ...looseOut].map(x => x.id)))
    .map(g => ({ provider: g.provider, count: g.bills.length, amountSen: g.bills.reduce((n, x) => n + x.amountSen, 0), expenseIds: g.bills.map(x => x.expenseId) }));
  return json({ saved: saved.length, locked, recordedElsewhere: elsewhere, requested, rolled, toPay, scanned, unchanged }, 201);
};
