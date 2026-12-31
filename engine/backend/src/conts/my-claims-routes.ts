// Conts only (not part of Houzs's code): what a member of staff does with their own receipts and requests (SOP 3.2, 6;
// design docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md §4.3-4.7). The same router is mounted
// twice: /api/claims for someone signed in to the engine (staffFromSession), and /api/claims-forward for a call
// Property OS forwards on a person's behalf (staffFromAssertion). Every query is limited to the caller; a keeper's to
// their own float.
//   GET  /me                       who I am here: field or office, where my receipts go, whether I keep a float
//   POST /extract                  { files: [{ name, mime, dataBase64 }], kind? } -> { amountSen, date, vendorName }; kind
//                                  'request' (a Direct pay bill) adds { dueDate, summary, documentKind, supplier }
//   GET  /payees                   who else a claim can be paid to by name: staff whose account is saved (office staff)
//   POST /already-booked           { amountSen, supplierId?, name?, date?, invoiceNumber?, items?, excludeRequestId? } -> { matches }:
//                                  the bill booked before? asked before sending (already-booked.ts)
//   POST /receipts                 hand in a receipt (paid from my department's float, or by finance)
//   GET  /receipts?month=          my receipts
//   POST /receipts/:id/withdraw    delete my receipt while finance has not checked it
//   GET  /receipts/:id/files/:fileId   a receipt's file: mine, or on the float I keep
//   GET  /float?month=             the float I keep, with its receipts
//   POST /float/top-up-request     ask finance to top my float up
//   GET  /jobs                     maintenance jobs I may put a receipt on
//   GET  /units                    units to name on a receipt
//   GET  /accounts, /projects       what a cost is, and the project it is on
//   GET  /suppliers?q=, /purchase-orders?q=&supplierId=   who finance pays (office staff)
//   GET  /purchase-orders?ids=     the POs one claim pays, each with what is left on it (office staff)
//   GET  /production-orders?ids=   the production orders one claim pays, and the claim already on each (office staff)
//   POST /utility-bills/*          scanned utility bills from Property OS (utility-bill-routes.ts; office staff)
//   /cleaning-invoices/*           outside cleaning jobs billed and paid, from Property OS (cleaning-billing.ts; office staff)
//   /airbnb-journals               an Airbnb payout's journal entry, from Property OS (airbnb-journal.ts; office staff)
//   /owner-ledger/*                what owners are owed: the bills they paid for us, and each month's Make final, from
//                                  Property OS (owner-ledger-routes.ts; office staff)
//   GET  /finance-waiting          how many payment requests and claims wait for finance to pay (office staff; Property
//                                  OS shows it on the Payment requests menu entry only to those who open the Ledger)
//   GET  /formal-invoices          my requests and receipts whose formal invoice finance asked for, or that wait for
//                                  finance to accept the one I sent (formal-invoice-routes.ts; chew, 18 Dec 2026)
//   POST /requests/:id/formal-invoice, /receipts/:id/formal-invoice   { files } send it
import { auditWrites } from '../middleware/auditWrites';
import { cleaningBillingRoutes } from './cleaning-billing';
import { airbnbJournalRoutes } from './airbnb-journal';
import { ownerLedgerRoutes } from './owner-ledger-routes';
import { stayMonthRoutes } from './stay-months-routes';
import { paginateAll } from '../scm/lib/paginate-all';
import { Hono } from 'hono';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { todayMyt } from '../scm/lib/my-time';
import { DOC_FILE_MIMES } from '../scm/lib/doc-files';
import { MAX_CLAIM_FILES, MAX_FILES, decodeFiles, fileResponse, removeFiles, storeFiles } from './claims-files';
import { docMonthTag, insertWithDocNoRetry, mintMonthlyDocNo } from '../scm/lib/doc-no';
import { BILL_MODEL, extractOneBill, matchSupplier } from '../acc/bill-extract';
import { requestAiTag } from '../services/aiUsage';
import { lineDepartment, resolveFloatId } from './petty-cash';
import { CLAIM_WAITING_STATUSES, stillWaiting } from './finance-waiting';
import { RECEIPT_COLS, allRows, filesOf, floatBalances, linesAndPos, monthRange, receiptView, staffNames, type FloatRow, type ReceiptRow } from './petty-cash-store';
import { MAX_CLAIM_POS, claimOnPos, posNamed, posToClaim } from './po-claims';
import { claimOnProductionOrders, claimedMeanwhile, productionOrdersToClaim } from './production-claims';
import type { Staff } from './staff-identity';
import { bankDetailsOf, lastFour, sameName, savedBanksOf } from './petty-cash-routes';
import { billColumns, findBooked, readAsk } from './already-booked';
import { askTopUp, openTopUpRequests } from './petty-cash-topup';
import { buildLines, defaultLineSubs, linesOnPo, withTargetLabels } from './claims-lines';
import { readRecoveries, recoveriesOf, saveRecoveries } from './owner-recovery';
import { RENO_KIND_OF, loadSubDepartments, projectRenoKind, projectSide, subForStaffDepartment } from './sub-departments';
import { myRequestRoutes } from './payment-request-routes';
import { renoReviewRoutes } from './reno-review-routes';
import { revisionReviewRoutes } from './request-revision-review';
import { utilityBillRoutes } from './utility-bill-routes';
import { myFormalInvoicesHandler, sendReceiptFormalInvoiceHandler, sendRequestFormalInvoiceHandler } from './formal-invoice-routes';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const staffOf = (c: Ctx): Staff => c.get('staff');
const bodyOf = async (c: Ctx): Promise<Record<string, unknown> | null> => { try { return await c.req.json(); } catch { return null; } };

/** The float that pays my receipts: my override, else my department's active float, else none. */
async function myFloatId(sb: any, companyId: number, staff: Staff): Promise<string | null> {
  const [{ data: ov }, { data: floats }] = await Promise.all([
    sb.from('petty_cash_overrides').select('user_id, float_id').eq('company_id', companyId).eq('user_id', staff.userId),
    sb.from('petty_cash_floats').select('id, department_id').eq('company_id', companyId).eq('active', true),
  ]);
  const overrides = new Map(((ov ?? []) as Array<{ user_id: string; float_id: string }>).map(o => [o.user_id, o.float_id]));
  const live = (floats ?? []) as Array<{ id: string; department_id: string }>;
  const id = resolveFloatId(staff.userId, staff.departmentId, overrides, new Map(live.map(f => [f.department_id, f.id])));
  /* An override pointing at a float that has since closed falls back to the department's. */
  return id && live.some(f => f.id === id) ? id : resolveFloatId(staff.userId, staff.departmentId, new Map(), new Map(live.map(f => [f.department_id, f.id])));
}

async function keptFloat(sb: any, companyId: number, staff: Staff): Promise<FloatRow | null> {
  const { data } = await sb.from('petty_cash_floats').select('*').eq('company_id', companyId).eq('keeper_user_id', staff.userId).eq('active', true).maybeSingle();
  return (data as FloatRow | null) ?? null;
}

export const meHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const s = staffOf(c);
  const sb = c.get('supabase');
  const [floatId, kept] = await Promise.all([myFloatId(sb, co.companyId, s), keptFloat(sb, co.companyId, s)]);
  return c.json({ userId: s.userId, name: s.name, field: s.field, lineDepartment: lineDepartment(s.side), route: floatId ? 'float' : 'finance', keepsFloat: !!kept });
};

/** GET /my-bank — the signed-in person's saved bank details (finance's record first, else HR's), to prefill a Direct Claim
 *  to Me. Read only: a claim keeps the details given on it and never changes the saved ones. */
export const myBankHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const s = staffOf(c);
  const bank = await bankDetailsOf(c.get('supabase'), co.companyId, s.userId);
  /* HR keeps no name on the account: the person's own name is the likeliest, and the form lets them change it. */
  return c.json({ bank: bank ? { ...bank, accountName: bank.accountName || s.name || null } : null });
};

/** GET /payees — the staff a claim can be paid to by name, because their account is saved (chew, 16 Dec 2026: KENG hands
 *  claims in for Mr Lim Wei Liang). Names only, with the name on the account when it is another: the number is read here
 *  when the claim is handed in (savedPayee) and never goes to the form. Office staff only. */
export const payeesHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const me = staffOf(c);
  if (me.field) return c.json({ payees: [] });
  const sb = c.get('supabase');
  const { data, error } = await sb.schema('public').from('conts_staff').select('id, full_name').eq('active', true);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const others = ((data ?? []) as Array<{ id: string; full_name: string }>).filter(p => String(p.id) !== me.userId);
  const saved = await savedBanksOf(sb, co.companyId, others.map(p => String(p.id)));
  const payees = others.flatMap(p => {
    const bank = saved.get(String(p.id));
    return bank ? [{ userId: String(p.id), name: p.full_name, accountName: bank.accountName && !sameName(bank.accountName, p.full_name) ? bank.accountName : null }] : [];
  }).sort((a, b) => a.name.localeCompare(b.name));
  return c.json({ payees });
};

/** The saved account of the person a claim names, as the claim keeps it; null when they are not active staff or nothing
 *  usable is saved. */
async function savedPayee(sb: any, companyId: number, userId: string): Promise<ReturnType<typeof claimBank>> {
  const { data } = await sb.schema('public').from('conts_staff').select('id, full_name').eq('id', userId).eq('active', true).maybeSingle();
  const person = data as { id: string; full_name: string } | null;
  const bank = person ? await bankDetailsOf(sb, companyId, String(person.id)) : null;
  return bank ? claimBank({ ...bank, accountName: bank.accountName || person!.full_name }) : null;
}

export const extractHandler = async (c: Ctx): Promise<Response> => {
  const key = (c.env as { ANTHROPIC_API_KEY?: string } | undefined)?.ANTHROPIC_API_KEY;
  if (!key) return c.json({ error: 'anthropic_key_missing', message: 'Reading receipts is not set up yet. Type the amount.' }, 503);
  const body = await bodyOf(c);
  const files = body?.files;
  /* kind "request": the bill on a Direct pay request (Houzs payment-request-bill.ts, owner 2026-10-02 there: the
     request fills its empty fields from the bill it reads). Anything else is a receipt being handed in. */
  const forRequest = body?.kind === 'request';
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) return c.json({ error: 'validation', message: forRequest ? 'Add the bill.' : 'Add the receipt photos.' }, 422);
  const bill = (files as Array<Record<string, unknown>>).map(f => ({ name: String(f.name ?? 'receipt'), mime: String(f.mime ?? ''), dataBase64: String(f.dataBase64 ?? '') }));
  if (bill.some(f => !DOC_FILE_MIMES.has(f.mime))) return c.json({ error: 'bad_type', message: 'Photos (JPEG, PNG, WebP) or a PDF only.' }, 400);
  const r = await extractOneBill(key, bill, requestAiTag(c, forRequest ? 'request_bill' : 'claim_receipt', BILL_MODEL));
  if (!r.ok) return c.json({ amountSen: null, date: null, vendorName: null, unreadable: true });
  const x = r.extraction;
  /* The bill's own number (a Lalamove / Grab order ID too) and what it is for go back as well: the form checks them
     against papers already in before sending (already-booked.ts) and hands them in with the bill, so the next bill is
     checked against this one (migration 0498). */
  const items = x.lines.map(l => l.description).filter((d): d is string => !!d).join(" · ").slice(0, 500);
  const read = { amountSen: x.totalSen ?? null, date: x.invoiceDate && DATE.test(x.invoiceDate) ? x.invoiceDate : null, vendorName: x.vendorName ?? null,
    invoiceNumber: x.invoiceNumber ?? null, items: items || x.summary || null };
  if (!forRequest) return c.json(read);
  /* The supplier the bill names, matched in plain code against the company's list (office staff only, as the supplier
     picker); none when two fit equally. The person still picks; nothing is written here. */
  let supplier: { id: string; code: string | null; name: string } | null = null;
  const co = requireActiveCompanyId(c);
  if (co.ok && !staffOf(c).field && x.vendorName) {
    const list = await paginateAll<{ id: string; code: string | null; name: string }>((f, t) =>
      c.get('supabase').from('suppliers').select('id, code, name').eq('company_id', co.companyId).order('name').order('id').range(f, t));
    const m = list.error ? null : matchSupplier(x.vendorName, (list.data ?? []).slice(0, 5000));
    supplier = m ? { id: m.supplier.id, code: m.supplier.code, name: m.supplier.name } : null;
  }
  return c.json({ ...read, dueDate: x.dueDate && DATE.test(x.dueDate) ? x.dueDate : null, summary: x.summary ?? null, documentKind: x.documentKind, supplier });
};

/** The bank given on a Direct Claim to Me (chew, 12 Nov 2026): the bank, the account number (digits only, 5 to 30) and the
 *  name on the account. Null when any is missing or wrong. */
export function claimBank(x: unknown): { bankName: string; accountNo: string; accountName: string } | null {
  const v = (x ?? {}) as Record<string, unknown>;
  const bankName = String(v.bankName ?? '').trim();
  const accountNo = String(v.accountNo ?? '').replace(/[\s-]/g, '');
  const accountName = String(v.accountName ?? '').trim();
  if (!bankName || bankName.length > 60 || !/^\d{5,30}$/.test(accountNo) || !accountName || accountName.length > 100) return null;
  return { bankName, accountNo, accountName };
}

export const handInHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const staff = staffOf(c);
  const sb = c.get('supabase');
  const bucket = c.env?.SLIPS;
  if (!bucket) return c.json({ error: 'not_configured', message: 'File storage is not set up yet.' }, 501);
  const b = await bodyOf(c);
  if (!b) return c.json({ error: 'invalid_json' }, 400);
  const amountSen = Number(b.amountSen);
  if (!(Number.isInteger(amountSen) && amountSen > 0)) return c.json({ error: 'validation', message: 'Enter the amount on the receipt.' }, 422);
  const spendDate = DATE.test(String(b.spendDate ?? '')) ? String(b.spendDate) : todayMyt();
  if (spendDate > todayMyt()) return c.json({ error: 'validation', message: 'The receipt date cannot be in the future.' }, 422);
  /* Direct Claim to Me (chew, 12 Nov 2026): finance pays it back by transfer, to the bank given on the claim, and no float
     is touched. The saved bank records (HR's and finance's own) are only read, for the form's prefill (GET /my-bank). */
  const direct = b.payBack === 'finance';
  /* Or to a member of staff named by the office: the account saved for them (GET /payees). */
  const payeeUserId = direct && b.payeeUserId ? String(b.payeeUserId) : null;
  if (payeeUserId && staff.field) return c.json({ error: 'validation', message: 'Paying someone else back is asked for by the office.' }, 422);
  const bank = !direct ? null : payeeUserId ? await savedPayee(sb, co.companyId, payeeUserId) : claimBank(b.bank);
  if (payeeUserId && !bank) return c.json({ error: 'validation', message: 'No bank account is saved for that person. Type the account instead.' }, 422);
  if (direct && !bank) return c.json({ error: 'validation', message: 'Enter the bank the money goes to: the bank, the account number (digits only) and the name on the account.' }, 422);
  /* The caller may name the receipt's id (a uuid): sent again after a lost reply, the same receipt comes back instead
     of a second one being made. */
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const askedId = typeof b.id === 'string' && UUID.test(b.id) ? b.id.toLowerCase() : null;
  if (askedId) {
    const { data: seen } = await sb.from('staff_receipts').select('id, receipt_no, float_id, submitter_user_id, status').eq('id', askedId).maybeSingle();
    if (seen) {
      if (seen.submitter_user_id !== staff.userId) return c.json({ error: 'conflict', message: 'That receipt was already sent. Refresh the list.' }, 409);
      return c.json({ id: seen.id, receiptNo: seen.receipt_no, route: seen.float_id ? 'float' : 'finance' }, 200);
    }
  }
  /* The supplier and the PO the claim paid for, as on a Direct pay request (chew, 2 Dec 2026: Claim to me chooses a PO
     the same way): the PO names its supplier, the supplier's name is the shop when none is typed, and the PO's projects
     fill the lines that name none. Ticked on the PO list, one claim pays several (chew, 16 Dec 2026): each line names its
     own. The money still goes back to the person. A field worker sees neither list. */
  const sent = Array.isArray(b.lines) ? (b.lines as Array<Record<string, unknown>>) : [];
  const several = sent.some(l => l.purchaseOrderId);
  let supplierId = b.supplierId ? String(b.supplierId) : null;
  let purchaseOrderId = b.purchaseOrderId ? String(b.purchaseOrderId) : null;
  if (staff.field && (supplierId || purchaseOrderId || several)) return c.json({ error: 'validation', message: 'A supplier or a purchase order is named by the office.' }, 422);
  if (several && purchaseOrderId) return c.json({ error: 'validation', message: 'Name the purchase order on the claim or on its lines, not both.' }, 422);
  /* Or several production orders (finance, 30 Dec 2026: outside workers' Grab trips, one order each). They have no
     supplier to pay, and one already on a claim is refused. */
  const onProduction = sent.some(l => l.productionOrderId);
  if (onProduction && staff.field) return c.json({ error: 'validation', message: 'A production order is named by the office.' }, 422);
  if (onProduction && (several || purchaseOrderId || supplierId)) return c.json({ error: 'validation', message: 'Claim production orders and purchase orders separately.' }, 422);
  let supplierName: string | null = null;
  let rawLines: unknown = b.lines;
  let poOfLine: Array<string | null> = [];
  if (onProduction) {
    const on = await claimOnProductionOrders(sb, co.companyId, sent);
    if (!on.ok) return c.json({ error: 'validation', message: on.message }, 422);
    rawLines = on.lines;
  } else if (several) {
    const on = await claimOnPos(sb, co.companyId, sent);
    if (!on.ok) return c.json({ error: 'validation', message: on.message }, 422);
    rawLines = on.lines;
    const suppliers = new Map(on.pos.map(p => [p.supplierId, p.supplierName]));
    supplierId = suppliers.size === 1 ? on.pos[0]!.supplierId : null;
    supplierName = [...suppliers.values()].join(', ');
    if (on.pos.length === 1) purchaseOrderId = on.pos[0]!.id;
    else poOfLine = sent.map(l => String(l.purchaseOrderId));
  } else if (purchaseOrderId) {
    const po = (await posNamed(sb, co.companyId, [purchaseOrderId])).at(0);
    if (!po) return c.json({ error: 'validation', message: 'That purchase order was not found.' }, 422);
    supplierId = po.supplierId;
    supplierName = po.supplierName;
    rawLines = linesOnPo(b.lines, po.shares, amountSen);
  } else if (supplierId) {
    const { data: s } = await sb.from('suppliers').select('id, name').eq('company_id', co.companyId).eq('id', supplierId).maybeSingle();
    if (!s) return c.json({ error: 'validation', message: 'That supplier was not found.' }, 422);
    supplierName = String(s.name);
  }
  const decoded = decodeFiles(b.files, 'a photo of the receipt', MAX_CLAIM_FILES);
  if (!decoded.ok) return c.json({ error: decoded.error, message: decoded.message }, decoded.status);
  const built = await buildLines(sb, staff, rawLines, amountSen, co.companyId);
  if (!built.ok) return c.json({ error: 'validation', message: built.message }, 422);
  /* What a unit's owner pays back (chew, 23 Nov 2026: claims as payment requests): charged once finance checks it (0363). */
  const recover = readRecoveries(rawLines, built.lines);
  if (!recover.ok) return c.json({ error: 'validation', message: recover.message }, 422);

  /* A proper receipt for one finance rejected replaces it and keeps its float. The old one is claimed first, so two
     replacements at once cannot both be made; it goes back to Rejected if this one is not saved. */
  let replaces: ReceiptRow | null = null;
  if (b.replacesId) {
    const { data } = await sb.from('staff_receipts').select(RECEIPT_COLS).eq('company_id', co.companyId).eq('id', String(b.replacesId)).eq('submitter_user_id', staff.userId).maybeSingle();
    replaces = (data as ReceiptRow | null) ?? null;
    if (!replaces) return c.json({ error: 'not_found' }, 404);
    const { data: claimed } = await sb.from('staff_receipts').update({ status: 'REPLACED', updated_at: new Date().toISOString() })
      .eq('id', replaces.id).eq('status', 'REJECTED').select('id').maybeSingle();
    if (!claimed) return c.json({ error: 'not_rejected', message: 'Only a rejected receipt can be replaced.' }, 409);
  }
  const unclaim = async () => { if (replaces) await sb.from('staff_receipts').update({ status: 'REJECTED' }).eq('id', replaces.id).eq('status', 'REPLACED'); };
  // A replacement keeps the old receipt's float, unless finance is now asked to pay it back.
  const floatId = direct ? null : replaces ? replaces.float_id : await myFloatId(sb, co.companyId, staff);
  /* SOP 1.1: each line starts on the float's department's sub-department (a job's on Maintenance), else the person's. */
  await defaultLineSubs(sb, co.companyId, built.lines, { staffDepartmentId: staff.departmentId, floatId });
  const source = c.get('claimsSource') === 'forward' ? (staff.field ? 'field_app' : 'property_os') : 'engine';

  /* Files first, under the receipt's own id: a failed upload leaves no receipt behind. */
  const id = askedId ?? crypto.randomUUID();
  let stored: Awaited<ReturnType<typeof storeFiles>> = [];
  try { stored = await storeFiles(bucket, `claims/${co.companyId}/${id}`, decoded.files); } catch {
    await unclaim();
    return c.json({ error: 'upload_failed', message: 'The photos could not be saved. Try again.' }, 502);
  }
  const fail = async (reason: string) => {
    await sb.from('staff_receipts').delete().eq('id', id);
    await removeFiles(bucket, stored.map(s => s.r2_key));
    await unclaim();
    return c.json({ error: 'save_failed', reason }, 500);
  };
  const { data: row, error } = await insertWithDocNoRetry<{ id: string; receipt_no: string }>(
    () => mintMonthlyDocNo(sb, 'staff_receipts', 'receipt_no', `CLM-${docMonthTag(spendDate)}`),
    no => sb.from('staff_receipts').insert({
      id, company_id: co.companyId, receipt_no: no, submitter_user_id: staff.userId, float_id: floatId, spend_date: spendDate,
      amount_sen: amountSen, vendor_name: (b.vendorName ? String(b.vendorName) : supplierName)?.slice(0, 200) || null, note: b.note ? String(b.note).slice(0, 500) : null,
      /* What the receipt says (its number, a Lalamove order ID, its date and items), for the already-booked check (0498). */
      ...billColumns(b),
      status: 'HANDED_IN', replaces_id: replaces?.id ?? null, source,
      ...(bank ? { payee_bank_name: bank.bankName, payee_account_no: bank.accountNo, payee_account_name: bank.accountName } : {}),
      ...(supplierId ? { supplier_id: supplierId } : {}), ...(purchaseOrderId ? { purchase_order_id: purchaseOrderId } : {}),
    }).select('id, receipt_no').single(),
  );
  if (error || !row) return fail(error?.message ?? 'insert returned nothing');
  const ins = await sb.from('staff_receipt_lines').insert(built.lines.map((l, i) => ({ ...l, receipt_id: id, purchase_order_id: poOfLine[i] ?? null,
    ...(onProduction ? { production_order_id: String(sent[i]!.productionOrderId) } : {}) })));
  if (ins.error) return fail(ins.error.message);
  if (onProduction) {
    let taken: string | null;
    try { taken = await claimedMeanwhile(sb, co.companyId, id, sent.map(l => String(l.productionOrderId))); } catch (e) { return fail((e as Error).message); }
    if (taken) { await fail(taken); return c.json({ error: 'already_claimed', message: taken }, 409); }
  }
  const fr = await sb.from('staff_receipt_files').insert(stored.map(s => ({ ...s, receipt_id: id })));
  if (fr.error) return fail(fr.error.message);
  const rv = await saveRecoveries(sb, id, recover.byUnit, staff.userId, 'receipt');
  if (rv) return fail(rv);
  return c.json({ id, receiptNo: row.receipt_no, route: floatId ? 'float' : 'finance' }, 201);
};

export const myReceiptsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const m = monthRange(c.req.query('month'));
  const userId = staffOf(c).userId;
  const all = await allRows<ReceiptRow>((f, t) => {
    let q = sb.from('staff_receipts').select(RECEIPT_COLS).eq('company_id', co.companyId).eq('submitter_user_id', userId);
    if (m) q = q.gte('spend_date', m.from).lt('spend_date', m.to);
    return q.order('id').range(f, t);
  });
  const rows = all.sort((a, b) => String(b.spend_date).localeCompare(String(a.spend_date)) || b.receipt_no.localeCompare(a.receipt_no));
  const ids = rows.map(r => r.id);
  const [{ lines, pos }, files, names, recovers] = await Promise.all([linesAndPos(sb, rows), filesOf(sb, ids), staffNames(sb), recoveriesOf(sb, ids, 'receipt')]);
  /* The account by its last four digits: a claim paid to a colleague by name holds their number (GET /payees). */
  const views = rows.map(r => {
    const v = receiptView(r, lines.get(r.id) ?? [], files.get(r.id) ?? [], names, pos);
    return { ...v, bank: v.bank && { ...v.bank, accountNo: lastFour(v.bank.accountNo) }, recoveries: recovers.get(r.id) ?? [] };
  });
  return c.json({ receipts: await withTargetLabels(sb, co.companyId, views) });
};

export const withdrawReceiptHandler = async (context: Ctx): Promise<Response> => {
  const activeCompany = requireActiveCompanyId(context);
  if (!activeCompany.ok) return context.json(activeCompany.refusal, 409);
  const supabase = context.get('supabase');
  const { data: receipt } = await supabase.from('staff_receipts').select('id, status, replaces_id').eq('company_id', activeCompany.companyId).eq('id', context.req.param('id')).eq('submitter_user_id', staffOf(context).userId).maybeSingle();
  if (!receipt) return context.json({ error: 'not_found' }, 404);
  const refused = () => context.json({ error: 'cannot_withdraw', message: 'Finance has started on this receipt, so it can no longer be deleted.' }, 409);
  if (receipt.status !== 'HANDED_IN') return refused();
  const { data: files } = await supabase.from('staff_receipt_files').select('r2_key').eq('receipt_id', receipt.id);
  const { data: removed, error } = await supabase.from('staff_receipts').delete().eq('id', receipt.id).eq('status', 'HANDED_IN').select('id').maybeSingle();
  if (error || !removed) return refused();
  if (receipt.replaces_id) await supabase.from('staff_receipts').update({ status: 'REJECTED' }).eq('id', receipt.replaces_id).eq('status', 'REPLACED');
  const bucket = context.env?.SLIPS;
  if (bucket) await removeFiles(bucket, ((files ?? []) as Array<{ r2_key: string }>).map(file => file.r2_key));
  return context.json({ ok: true });
};

export const receiptFileHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const staff = staffOf(c);
  const sb = c.get('supabase');
  const { data: r } = await sb.from('staff_receipts').select('id, submitter_user_id, float_id').eq('company_id', co.companyId).eq('id', c.req.param('id')).maybeSingle();
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (r.submitter_user_id !== staff.userId) {
    const kept = await keptFloat(sb, co.companyId, staff);
    if (!kept || kept.id !== r.float_id) return c.json({ error: 'not_found' }, 404);
  }
  const { data: f } = await sb.from('staff_receipt_files').select('r2_key, file_name, mime').eq('receipt_id', r.id).eq('id', c.req.param('fileId')).maybeSingle();
  if (!f) return c.json({ error: 'not_found' }, 404);
  const obj = await c.env?.SLIPS?.get(f.r2_key);
  if (!obj) return c.json({ error: 'not_found' }, 404);
  return fileResponse(obj, f.file_name, f.mime);
};

export const myFloatHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const f = await keptFloat(sb, co.companyId, staffOf(c));
  if (!f) return c.json({ error: 'not_found', message: 'You do not keep a petty cash float.' }, 404);
  const m = monthRange(c.req.query('month') ?? todayMyt().slice(0, 7));
  const all = await allRows<ReceiptRow>((fr, t) => {
    let q = sb.from('staff_receipts').select(RECEIPT_COLS).eq('company_id', co.companyId).eq('float_id', f.id);
    if (m) q = q.gte('spend_date', m.from).lt('spend_date', m.to);
    return q.order('id').range(fr, t);
  });
  const rows = all.sort((a, b) => String(b.spend_date).localeCompare(String(a.spend_date)) || b.receipt_no.localeCompare(a.receipt_no));
  const ids = rows.map(r => r.id);
  const [bal, { lines, pos }, files, names, asked] = await Promise.all([floatBalances(sb, [f]), linesAndPos(sb, rows), filesOf(sb, ids), staffNames(sb), openTopUpRequests(sb, co.companyId, [f.id])]);
  return c.json({
    float: { id: f.id, floatSen: Number(f.float_sen), topUpRequested: asked.has(f.id), topUpRequestNo: asked.get(f.id)?.requestNo ?? null, ...bal.get(f.id) },
    receipts: rows.map(r => receiptView(r, lines.get(r.id) ?? [], files.get(r.id) ?? [], names, pos)),
  });
};

export const topUpRequestHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const staff = staffOf(c);
  const f = await keptFloat(sb, co.companyId, staff);
  if (!f) return c.json({ error: 'not_found', message: 'You do not keep a petty cash float.' }, 404);
  /* A payment request to finance, made out to the keeper (petty-cash-topup.ts; chew, 26 Nov 2026). */
  const r = await askTopUp(sb, co.companyId, staff.userId, f);
  if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status);
  return c.json({ ok: true, requestId: r.id, requestNo: r.requestNo, amountSen: r.amountSen }, r.created ? 201 : 200);
};

export const myJobsHandler = async (c: Ctx): Promise<Response> => {
  const staff = staffOf(c);
  let q = c.get('supabase').schema('public').from('conts_maintenance_jobs').select('id, unit_id, title, assignee_user_id, state').neq('state', 'resolved');
  if (staff.field) q = q.eq('assignee_user_id', staff.userId);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ jobs: ((data ?? []) as Array<{ id: string; unit_id: string; title: string; state: string }>).map(j => ({ id: j.id, unitId: j.unit_id, title: j.title, state: j.state })) });
};

export const unitsHandler = async (c: Ctx): Promise<Response> => {
  const { data, error } = await c.get('supabase').schema('public').from('conts_units').select('id, building, unit_number, unit_code');
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  /* The code Property OS shows the unit by (A-12-01), else the number it was imported with (0350). */
  const units = ((data ?? []) as Array<{ id: string; building: string; unit_number: string; unit_code?: string | null }>).map(u => ({ id: u.id, building: u.building, unitNumber: u.unit_code || u.unit_number }))
    .sort((a, b) => a.building.localeCompare(b.building) || a.unitNumber.localeCompare(b.unitNumber, 'en', { numeric: true }));
  return c.json({ units });
};

/** What a cost can be: the chart's active expense accounts that are not headers or control accounts. Staff choose by
 *  name; finance can change it while checking. */
export const accountsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data, error } = await c.get('supabase').from('accounts').select('account_code, account_name, parent_code, special_type, account_type, is_active').eq('company_id', co.companyId).eq('is_active', true);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? []) as Array<{ account_code: string; account_name: string; parent_code: string | null; special_type: string | null; account_type: string }>;
  const headers = new Set(rows.map(a => a.parent_code).filter(Boolean));
  const accounts = rows.filter(a => a.account_type === 'EXPENSE' && !a.special_type && !headers.has(a.account_code))
    .map(a => ({ code: a.account_code, name: a.account_name })).sort((a, b) => a.name.localeCompare(b.name));
  return c.json({ accounts });
};

/** Projects a cost can be put on: the company's projects not archived, each with its side (the company's own Rental
 *  project is Rental, every other one Renovation) and brand, so a line offers only those that fit its department, as the
 *  payment voucher does (chew, 17 Nov 2026). */
export const projectsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data, error } = await sb.schema('public').from('projects').select('id, code, name, archived_at, funding, internal_department').eq('company_id', co.companyId).is('archived_at', null);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? []) as Array<{ id: number; code: string | null; name: string; funding: string | null; internal_department: string | null }>;
  const kinds = await projectRenoKind(sb, co.companyId, rows.map(p => Number(p.id)));
  const projects = rows.map(p => ({ id: Number(p.id), code: p.code, name: p.name, side: projectSide(p), renoKind: kinds.get(Number(p.id)) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return c.json({ projects });
};

/** The sub-departments a line can be put on (SOP 1.1: 自动带出部门（可以改）; chew 16 Nov 2026): the active ones, by
 *  department, and the one the person's own lines start on (their staff department's, else their side's built-in row). */
export const subDepartmentsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const s = staffOf(c);
  const loaded = await loadSubDepartments(c.get('supabase'), co.companyId);
  if (!loaded.ok) return c.json({ error: 'load_failed', reason: loaded.error }, 500);
  let mine: string | null = null;
  try { mine = subForStaffDepartment(loaded.list, s.departmentId, lineDepartment(s.side)).id; } catch { /* not set up yet */ }
  /* renoKind: the brand a Renovation sub-department's projects are; maintenance: a Rental one whose lines may name a job. */
  const subDepartments = loaded.list.filter(x => x.active).map(x => ({ id: x.id, department: x.department, name: x.name,
    renoKind: x.fixedKey ? RENO_KIND_OF[x.fixedKey] ?? null : null, maintenance: x.department === 'rental' && /maint/i.test(x.name) }));
  return c.json({ subDepartments, mine });
};

/** Suppliers and purchase orders to ask finance to pay, by name or number. Office staff only. */
export const suppliersHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  if (staffOf(c).field) return c.json({ suppliers: [] });
  const q = String(c.req.query('q') ?? '').trim().replace(/[%,()]/g, '');
  /* Typed: the first 50 that match. Nothing typed: every supplier of the company (up to 5,000), for the picker's table
     to filter in the browser (chew, 2 Nov 2026: the list showed nothing until two letters were typed elsewhere). */
  const read = await paginateAll<{ id: string; code: string; name: string }>((f, t) => {
    let query = c.get('supabase').from('suppliers').select('id, code, name').eq('company_id', co.companyId);
    if (q) query = query.or(`name.ilike.%${q}%,code.ilike.%${q}%`);
    return query.order('name').order('id').range(f, q ? Math.min(t, 49) : t);
  });
  if (read.error) return c.json({ error: 'load_failed', reason: String((read.error as { message?: string }).message ?? read.error) }, 500);
  const rows = (read.data ?? []).slice(0, q ? 50 : 5000);
  return c.json({ suppliers: rows.map(s => ({ id: s.id, code: s.code, name: s.name })) });
};
export const purchaseOrdersHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  if (staffOf(c).field) return c.json({ purchaseOrders: [] });
  const ids = String(c.req.query('ids') ?? '').split(',').filter(Boolean);
  if (ids.length > MAX_CLAIM_POS) return c.json({ error: 'validation', message: `${MAX_CLAIM_POS} purchase orders at most on one claim.` }, 422);
  if (ids.length) return c.json({ purchaseOrders: await posToClaim(c.get('supabase'), co.companyId, ids) });
  const q = String(c.req.query('q') ?? '').trim().replace(/[%,()]/g, '');
  let query = c.get('supabase').from('purchase_orders').select('id, po_number, supplier_id, status, total_sen, project_id').eq('company_id', co.companyId).neq('status', 'CANCELLED');
  if (q) query = query.ilike('po_number', `%${q}%`);
  /* A supplier picked first lists its own POs (chew, 25 Nov 2026). */
  const supplierId = String(c.req.query('supplierId') ?? '').trim();
  if (supplierId) query = query.eq('supplier_id', supplierId);
  if (!q && !supplierId) return c.json({ purchaseOrders: [] });
  const { data, error } = await query.order('po_number', { ascending: false }).limit(50);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ purchaseOrders: ((data ?? []) as Array<{ id: string; po_number: string; supplier_id: string; status: string; total_sen: number; project_id: number | null }>)
    .map(p => ({ id: p.id, poNumber: p.po_number, supplierId: p.supplier_id, status: p.status, totalSen: Number(p.total_sen), projectId: p.project_id })) });
};
/** The production orders ticked on their list, for one claim. No search by number: an order's price is for those who may
 *  open it there (scm/routes/production-orders.ts mayReadProductionPrices). */
export const productionOrdersHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  if (staffOf(c).field) return c.json({ purchaseOrders: [] });
  const ids = String(c.req.query('ids') ?? '').split(',').filter(Boolean);
  if (ids.length > MAX_CLAIM_POS) return c.json({ error: 'validation', message: `${MAX_CLAIM_POS} production orders at most on one claim.` }, 422);
  return c.json({ purchaseOrders: ids.length ? await productionOrdersToClaim(c.get('supabase'), co.companyId, ids) : [] });
};

/** The staff router. `source` marks which mount it is, for the receipt's source. */
/** The Payment requests screen's "Waiting for payment" view, as one number (chew, 19 Nov 2026: the menu shows how many
 *  are pending): requests still SUBMITTED with no voucher (not cancelled) and no live AP invoice on them, and claims
 *  finance pays back (no float) handed in or checked with no voucher yet. What finance has started (a voucher or an AP
 *  invoice made) is no longer pending for it (chew, 20 Nov 2026); the person who asked still sees it waiting. Only a
 *  count leaves here, never a row; field staff get 0. */
export const financeWaitingHandler = async (c: Ctx): Promise<Response> => {
  if (staffOf(c).field) return c.json({ count: 0, requests: 0, claims: 0, revised: 0 });
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  try {
    const [rows, cl] = await Promise.all([
      allRows<{ id: string; ap_invoice_id: string | null; parent_request_id: string | null }>((f, t) => sb.from('payment_requests').select('id, ap_invoice_id, parent_request_id').eq('company_id', co.companyId).eq('status', 'SUBMITTED').order('id').range(f, t)),
      sb.from('staff_receipts').select('id', { count: 'exact', head: true }).eq('company_id', co.companyId).is('float_id', null).is('payback_pv_id', null).in('status', [...CLAIM_WAITING_STATUSES]),
    ]);
    if (cl.error) throw new Error(cl.error.message);
    const requests = (await stillWaiting(sb, rows)).length;
    const claims = Number(cl.count ?? 0);
    /* A supplier's revised quotation or invoice waiting for finance to check (request-revisions.ts). */
    const rv = await sb.from('payment_request_revisions').select('id', { count: 'exact', head: true }).eq('company_id', co.companyId).eq('status', 'FINANCE');
    if (rv.error) throw new Error(rv.error.message);
    const revised = Number(rv.count ?? 0);
    return c.json({ count: requests + claims + revised, requests, claims, revised });
  } catch {
    return c.json({ error: 'count_failed', message: 'The waiting count could not be read.' }, 500);
  }
};

/** Has this bill been booked before? Asked by the form before it sends a request, claim or petty cash receipt
 *  (already-booked.ts). Read only; the person decides. */
export const alreadyBookedHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const b = await bodyOf(c);
  const ask = b ? readAsk(b, todayMyt()) : null;
  if (!ask) return c.json({ error: 'validation', message: 'Send the amount.' }, 422);
  /* A field worker names no supplier (the office does); their check is by the name on the receipt. */
  if (staffOf(c).field) ask.supplierId = null;
  return c.json({ matches: await findBooked(c.get('supabase'), co.companyId, ask) });
};

export function myClaimsRouter(source: 'session' | 'forward') {
  const r = new Hono<{ Variables: Record<string, unknown> }>();
  r.use('*', async (c, next) => { c.set('claimsSource', source); await next(); });
  // eslint-disable-next-line no-restricted-syntax -- this router's variables are untyped; the middleware reads them by name
  r.use('*', auditWrites('claims') as never);
  r.get('/me', meHandler);
  r.get('/my-bank', myBankHandler);
  r.get('/payees', payeesHandler);
  r.post('/extract', extractHandler);
  r.post('/already-booked', alreadyBookedHandler);
  r.post('/receipts', handInHandler);
  r.get('/receipts', myReceiptsHandler);
  r.post('/receipts/:id/withdraw', withdrawReceiptHandler);
  r.get('/receipts/:id/files/:fileId', receiptFileHandler);
  r.get('/float', myFloatHandler);
  r.post('/float/top-up-request', topUpRequestHandler);
  r.get('/jobs', myJobsHandler);
  r.get('/units', unitsHandler);
  r.get('/accounts', accountsHandler);
  r.get('/projects', projectsHandler);
  r.get('/sub-departments', subDepartmentsHandler);
  r.get('/finance-waiting', financeWaitingHandler);
  r.get('/suppliers', suppliersHandler);
  r.get('/purchase-orders', purchaseOrdersHandler);
  r.get('/production-orders', productionOrdersHandler);
  r.get('/formal-invoices', myFormalInvoicesHandler);
  r.post('/receipts/:id/formal-invoice', sendReceiptFormalInvoiceHandler);
  r.post('/requests/:id/formal-invoice', sendRequestFormalInvoiceHandler);
  myRequestRoutes(r);
  utilityBillRoutes(r);
  if (source === 'forward') renoReviewRoutes(r);
  if (source === 'forward') revisionReviewRoutes(r);
  if (source === 'forward') cleaningBillingRoutes(r);
  if (source === 'forward') airbnbJournalRoutes(r);
  if (source === 'forward') ownerLedgerRoutes(r);
  if (source === 'forward') stayMonthRoutes(r);
  return r;
}
