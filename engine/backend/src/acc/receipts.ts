// ----------------------------------------------------------------------------
// acc/receipts — Official Receipts (GL redesign item 9, owner 2026-09-05).
//
// One receipt per customer payment, born the moment the payment is recorded
// — rows of scm.acc_official_receipts (its OWN table since docs/bugs/0658:
// the first migration named it acc_receipts, the general money-in receipt's
// table, and so built nothing):
//   DRAFT   printable with a DRAFT stamp, numbered on the draft series
//           ({co}DraftOR-YYMM-NNN) — the salesperson can hand something over;
//   FORMAL  the moment the money is CONFIRMED — which mints the channel
//           number: card when merchant recon confirms that payment; transfer
//           AND cash when finance confirms it against the bank statement and
//           names the bank it landed in (chew, 29 Oct 2026, SOP 4.2/4.5: the
//           company banks all its cash, so cash is confirmed onto a bank,
//           never the CASH account). FORMAL is what "received" means: the
//           payment posts, its deposit invoice issues and the project limit
//           counts it only from here (acc/receipt-confirm.ts).
//
// The channel letters are the PV letter table (scm.acc_bank_letters) — the
// same bank is the same letter on a voucher and a receipt; C is RESERVED for
// cash. Formal-number order per channel = the order money was confirmed, so
// a slow reconciliation never scrambles the cash run (the owner's exact
// worry: 期间的 or number 都是 cash 了不是?).
//
// Everything here is BEST-EFFORT from the payment flows' point of view: a
// receipt that fails to create must never un-record a payment (the money
// happened), so callers log and carry on — and ensureReceiptForPayment heals
// any gap the next time the receipt is needed.
// ----------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped throughout the acc layer (as in Houzs, where this code comes from) */
import { companyCodeById, docMonthTag, mintMonthlyDocNo } from '../scm/lib/doc-no';
import { docPrefixForCode } from '../scm/lib/companyScope';
import { chunkIn } from '../scm/lib/paginate-all';
import { noteNewlyConfirmed } from './newly-confirmed';
import { resolveRoles } from './rules';

export const CASH_SERIES_LETTER = 'C';

export type ReceiptPaymentInput = {
  source: 'SOPAY' | 'SIPAY';
  paymentId: string;
  companyId: number;
  companyCode: string;
  docNo: string | null;
  customerName?: string | null;
  method: string;
  amountSen: number;
  paidAt: string | null;
  createdBy?: string | null;
};

async function digitsOf(sb: any, companyId: number): Promise<number> {
  const { data, error } = await sb.from('acc_numbering').select('doc_digits').eq('company_id', companyId).maybeSingle();
  /* Width is cosmetic (the parser reads any length) — a blip here must not
     block a money confirmation, so the default width answers, out loud. */
  if (error) {
    // eslint-disable-next-line no-console
    console.error('[receipts] width read failed, defaulting to 3:', error.message);
    return 3;
  }
  return Number((data as { doc_digits?: number } | null)?.doc_digits ?? 3);
}

/** The channel letter for a money account: C for the company's CASH role,
    else the bank's own letter from the PV table. Null = not configured yet. */
export async function channelLetterFor(
  sb: any,
  companyId: number,
  accountCode: string,
): Promise<{ ok: true; letter: string | null } | { ok: false; reason: string }> {
  const roles = await resolveRoles(sb, companyId);
  if (accountCode === roles.CASH) return { ok: true, letter: CASH_SERIES_LETTER };
  const { data, error } = await sb.from('acc_bank_letters')
    .select('letter').eq('company_id', companyId).eq('account_code', accountCode).maybeSingle();
  if (error) return { ok: false, reason: error.message };
  return { ok: true, letter: (data as { letter?: string } | null)?.letter ?? null };
}

/** Who a receipt is from — RECEIVED FROM on its print (ported from Houzs, owner 2026-11-09: 为甚没有name 这些): the
    order's customer name, phone and address, and its brand (the letterhead the paper prints under); an invoice
    payment's, its invoice's name and brand with its order's phone and address, and the order's number. Keyed
    `${payment_source}:${doc_no}`. A Conts invoice payment's doc_no is its invoice number (receiptPaper); an older one
    may still hold the invoice's id, so both are looked up. Best-effort: a read that fails leaves the map short — a
    receipt prints without them rather than not at all. */
export type ReceiptParty = { name: string | null; phone: string | null; addressLines: string[]; salesOrder: string | null; branding: string | null;
  /** The order's building and unit, printed in the receipt's description (chew, 30 Nov 2026). */
  building?: string | null; unitNo?: string | null };

const textOf = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadReceiptParties(
  sb: Parameters<typeof receiptPaper>[0],
  companyId: number,
  receipts: ReadonlyArray<{ payment_source?: unknown; doc_no?: unknown }>,
): Promise<Map<string, ReceiptParty>> {
  const out = new Map<string, ReceiptParty>();
  const soDocs = new Set<string>();
  const siIds = new Set<string>();
  const siNos = new Set<string>();
  for (const r of receipts) {
    const doc = textOf(r.doc_no);
    if (!doc) continue;
    if (String(r.payment_source ?? '') === 'SIPAY') (UUID_RE.test(doc) ? siIds : siNos).add(doc); else soDocs.add(doc);
  }
  try {
    type Inv = { name: string | null; soDocNo: string | null; branding: string | null };
    const invoices = new Map<string, Inv>();
    const readInvoices = async (keys: Set<string>, col: 'id' | 'invoice_number') => {
      if (keys.size === 0) return;
      const si = await chunkIn<Record<string, unknown>>([...keys], (batch, lo, hi) => sb.from('sales_invoices')
        .select('id, invoice_number, debtor_name, so_doc_no, branding').eq('company_id', companyId).in(col, batch).order('id').range(lo, hi));
      if (si.error) throw new Error(`invoices: ${si.error.message}`);
      for (const r of si.data) {
        const soDocNo = textOf(r.so_doc_no);
        invoices.set(String(r[col]), { name: textOf(r.debtor_name), soDocNo, branding: textOf(r.branding) });
        if (soDocNo) soDocs.add(soDocNo);
      }
    };
    await readInvoices(siIds, 'id');
    await readInvoices(siNos, 'invoice_number');
    const orders = new Map<string, ReceiptParty>();
    if (soDocs.size > 0) {
      const so = await chunkIn<Record<string, unknown>>([...soDocs], (batch, lo, hi) => sb.from('mfg_sales_orders')
        .select('doc_no, debtor_name, phone, address1, address2, city, postcode, customer_state, branding, building, unit_no')
        .eq('company_id', companyId).in('doc_no', batch).order('doc_no').range(lo, hi));
      if (so.error) throw new Error(`orders: ${so.error.message}`);
      for (const r of so.data) {
        const town = [textOf(r.postcode), textOf(r.city)].filter(Boolean).join(' ');
        orders.set(String(r.doc_no), {
          name: textOf(r.debtor_name),
          phone: textOf(r.phone),
          addressLines: [textOf(r.address1), textOf(r.address2), textOf(town), textOf(r.customer_state)].filter((x): x is string => x !== null),
          salesOrder: String(r.doc_no),
          branding: textOf(r.branding),
          building: textOf(r.building),
          unitNo: textOf(r.unit_no),
        });
      }
    }
    for (const r of receipts) {
      const doc = textOf(r.doc_no);
      if (!doc) continue;
      if (String(r.payment_source ?? '') === 'SIPAY') {
        const inv = invoices.get(doc);
        if (!inv) continue;
        const o = inv.soDocNo ? orders.get(inv.soDocNo) : undefined;
        out.set(`SIPAY:${doc}`, {
          name: inv.name ?? o?.name ?? null, phone: o?.phone ?? null, addressLines: o?.addressLines ?? [],
          salesOrder: inv.soDocNo, branding: inv.branding ?? o?.branding ?? null, building: o?.building ?? null, unitNo: o?.unitNo ?? null,
        });
      } else {
        const o = orders.get(doc);
        if (o) out.set(`SOPAY:${doc}`, o);
      }
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[receipts] customer details not read:', e);
  }
  return out;
}

export function withReceiptParty<T extends { payment_source?: unknown; doc_no?: unknown; customer_name?: unknown }>(
  r: T,
  parties: Map<string, ReceiptParty>,
): T & { customer_name: string | null; phone: string | null; address_lines: string[]; sales_order: string | null; branding: string | null; building: string | null; unit_no: string | null } {
  const p = parties.get(`${String(r.payment_source ?? '')}:${String(r.doc_no ?? '')}`);
  return {
    ...r,
    customer_name: p?.name ?? textOf(r.customer_name) ?? null,
    phone: p?.phone ?? null,
    address_lines: p?.addressLines ?? [],
    sales_order: p?.salesOrder ?? null,
    branding: p?.branding ?? null,
    building: p?.building ?? null,
    unit_no: p?.unitNo ?? null,
  };
}

/** Each receipt with `approval_code`: its payment's approval code (the Ref No. a The Conts receipt prints; chew,
    3 Dec 2026), or null. Best-effort: a read that fails prints the receipt without it rather than not at all. */
export async function withApprovalCodes<T extends object>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same untyped PostgREST client as the other helpers here
  sb: any, companyId: number, rows: T[],
): Promise<Array<T & { approval_code: string | null }>> {
  const keyOf = (r: T): { payment_source?: unknown; payment_id?: unknown } => r as { payment_source?: unknown; payment_id?: unknown };
  const codes = new Map<string, string>();
  try {
    for (const [source, table] of [['SOPAY', 'mfg_sales_order_payments'], ['SIPAY', 'sales_invoice_payments']] as const) {
      const ids = [...new Set(rows.map(keyOf).filter((r) => String(r.payment_source ?? '') === source).map((r) => String(r.payment_id ?? '')).filter(Boolean))];
      for (let i = 0; i < ids.length; i += 150) {
        const { data, error } = await sb.from(table).select('id, approval_code').eq('company_id', companyId).in('id', ids.slice(i, i + 150));
        if (error) throw new Error(error.message);
        for (const p of (data ?? []) as Array<{ id: string; approval_code: string | null }>) {
          const code = textOf(p.approval_code);
          if (code) codes.set(`${source}:${String(p.id)}`, code);
        }
      }
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[receipts] approval codes not read:', e);
  }
  return rows.map((r) => ({ ...r, approval_code: codes.get(`${String(keyOf(r).payment_source ?? '')}:${String(keyOf(r).payment_id ?? '')}`) ?? null }));
}

/**
 * Create the DRAFT receipt for one recorded payment — idempotent on the
 * payment key (a retry or a second caller finds the existing row). Every
 * method, cash included, stays a draft until finance confirms the money.
 */
/** What the receipt reads: the number finance knows the sale by, and the customer. Callers hold the payment, and an
    invoice payment only knows its invoice's id, so both come from the sale. A failed read leaves what the caller gave. */
export async function receiptPaper(sb: any, p: ReceiptPaymentInput): Promise<{ docNo: string | null; customerName: string | null }> {
  const given = { docNo: p.docNo, customerName: p.customerName ?? null };
  if (!p.docNo) return given;
  try {
    if (p.source === 'SIPAY') {
      const { data } = await sb.from('sales_invoices').select('invoice_number, debtor_name').eq('id', p.docNo).maybeSingle();
      const si = data as { invoice_number?: string | null; debtor_name?: string | null } | null;
      return { docNo: si?.invoice_number ?? p.docNo, customerName: given.customerName ?? si?.debtor_name ?? null };
    }
    if (given.customerName) return given;
    const { data } = await sb.from('mfg_sales_orders').select('debtor_name').eq('doc_no', p.docNo).maybeSingle();
    return { docNo: p.docNo, customerName: (data as { debtor_name?: string | null } | null)?.debtor_name ?? null };
  } catch {
    return given;
  }
}

export async function createReceiptForPayment(
  sb: any,
  p: ReceiptPaymentInput,
): Promise<{ ok: true; id: number; orNumber: string; status: string } | { ok: false; reason: string }> {
  const { data: existing, error: exErr } = await sb.from('acc_official_receipts')
    .select('id, or_number, status')
    .eq('payment_source', p.source).eq('payment_id', p.paymentId).maybeSingle();
  if (exErr) return { ok: false, reason: exErr.message };
  if (existing) {
    const cur = existing as { id: number; or_number: string; status: string };
    return { ok: true, id: cur.id, orNumber: cur.or_number, status: cur.status };
  }

  const paper = await receiptPaper(sb, p);
  const prefix = docPrefixForCode(p.companyCode);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const draftNo = await mintMonthlyDocNo(sb, 'acc_official_receipts', 'or_number', `${prefix}DraftOR-${docMonthTag(p.paidAt)}`);
    const { data, error } = await sb.from('acc_official_receipts').insert({
      company_id: p.companyId,
      or_number: draftNo,
      status: 'DRAFT',
      payment_source: p.source,
      payment_id: p.paymentId,
      doc_no: paper.docNo,
      customer_name: paper.customerName,
      method: p.method,
      amount_sen: p.amountSen,
      paid_at: p.paidAt,
      created_by: p.createdBy ?? null,
    }).select('id').single();
    if (!error) {
      const id = Number((data as { id: number }).id);
      return { ok: true, id, orNumber: draftNo, status: 'DRAFT' };
    }
    const dupPayment = /payment_source|payment_id/.test(String(error.message ?? '')) && /duplicate key/i.test(String(error.message ?? ''));
    if (dupPayment) {
      const { data: again, error: againErr } = await sb.from('acc_official_receipts')
        .select('id, or_number, status').eq('payment_source', p.source).eq('payment_id', p.paymentId).maybeSingle();
      if (againErr) return { ok: false, reason: `receipt exists but could not be read back: ${againErr.message}` };
      if (again) {
        const cur = again as { id: number; or_number: string; status: string };
        return { ok: true, id: cur.id, orNumber: cur.or_number, status: cur.status };
      }
    }
    const numberClash = String(error.code ?? '') === '23505' || /duplicate key/i.test(String(error.message ?? ''));
    if (!numberClash) return { ok: false, reason: error.message };
  }
  return { ok: false, reason: 'could not mint a draft receipt number after 8 attempts' };
}

/**
 * Turn one DRAFT receipt FORMAL: mint the channel number from the money
 * account's letter (C = cash) and stamp who confirmed the money. Idempotent —
 * an already-formal receipt echoes itself.
 */
export async function formaliseReceipt(
  sb: any,
  input: { companyId: number; companyCode: string; receiptId: number; accountCode: string; actor: string | null },
): Promise<{ ok: true; orNumber: string; already?: boolean } | { ok: false; status: string; reason: string }> {
  const { data: rRaw, error: rErr } = await sb.from('acc_official_receipts')
    .select('id, or_number, status, company_id, paid_at')
    .eq('id', input.receiptId).eq('company_id', input.companyId).maybeSingle();
  if (rErr) return { ok: false, status: 'load_failed', reason: rErr.message };
  if (!rRaw) return { ok: false, status: 'not_found', reason: `receipt ${input.receiptId} not found` };
  const r = rRaw as { id: number; or_number: string; status: string; paid_at: string | null };
  if (r.status === 'FORMAL') return { ok: true, orNumber: r.or_number, already: true };

  const ch = await channelLetterFor(sb, input.companyId, input.accountCode);
  if (!ch.ok) return { ok: false, status: 'load_failed', reason: ch.reason };
  if (!ch.letter) {
    return {
      ok: false,
      status: 'bank_letter_missing',
      reason: `${input.accountCode} has no voucher letter yet, so the payment was not confirmed. Set its letter on Bank and voucher numbering, then confirm again.`,
    };
  }

  const digits = await digitsOf(sb, input.companyId);
  const prefix = docPrefixForCode(input.companyCode);
  const at = new Date().toISOString();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const formalNo = await mintMonthlyDocNo(sb, 'acc_official_receipts', 'or_number', `${prefix}${ch.letter}OR-${docMonthTag(r.paid_at)}`, digits);
    /* Only a DRAFT turns formal: of two confirms racing, the second touches
       nothing and echoes the first — one number, one bank. */
    const { data: won, error } = await sb.from('acc_official_receipts').update({
      or_number: formalNo,
      status: 'FORMAL',
      channel_account_code: input.accountCode,
      issued_at: at,
      issued_by: input.actor,
    }).eq('id', r.id).eq('status', 'DRAFT').select('id').maybeSingle();
    /* Its draft entry, if it has one, is posted in place by the payment's posting that follows (acc/payments). */
    if (!error && won) { noteNewlyConfirmed(sb, r.id); return { ok: true, orNumber: formalNo }; }
    if (!error) {
      const { data: again, error: againErr } = await sb.from('acc_official_receipts')
        .select('or_number, status').eq('id', r.id).maybeSingle();
      if (againErr) return { ok: false, status: 'load_failed', reason: againErr.message };
      const cur = again as { or_number: string; status: string } | null;
      if (cur?.status === 'FORMAL') return { ok: true, orNumber: cur.or_number, already: true };
      return { ok: false, status: 'save_failed', reason: `receipt ${input.receiptId} changed while it was being confirmed — try again` };
    }
    const clash = String(error.code ?? '') === '23505' || /duplicate key/i.test(String(error.message ?? ''));
    if (!clash) return { ok: false, status: 'save_failed', reason: error.message };
  }
  return { ok: false, status: 'save_failed', reason: 'could not mint a formal receipt number after 8 attempts' };
}

/** Methods whose rows are not money arriving from a customer, so finance has
    nothing to confirm and they keep their own rules: money moved between
    orders and its refund / move-out mirrors ('converted'), migration-era rows
    ('imported'), a customer credit balance applied to an invoice ('credit'). */
const NOT_RECEIVED_MONEY = new Set(['converted', 'imported', 'credit']);

/** Does this payment row count as received only once finance confirms it? */
export const awaitsConfirmation = (method: string | null | undefined, amountSen: unknown): boolean =>
  !NOT_RECEIVED_MONEY.has(String(method ?? '')) && Number(amountSen ?? 0) > 0;

/** The payments among these that already carry a LIVE posted entry (SOPAY /
    SIPAY, not reversed). A payment posted under the rule before confirmation
    (posted at recording) counts as confirmed: its money is in the books. */
async function livePostedIds(
  sb: any,
  companyId: number | null,
  source: 'SOPAY' | 'SIPAY',
  paymentIds: string[],
): Promise<{ ok: true; ids: Set<string> } | { ok: false; reason: string }> {
  const ids = new Set<string>();
  for (let i = 0; i < paymentIds.length; i += 150) {
    let q = sb.from('journal_entries').select('source_doc_no, reversed')
      .eq('source_type', source).eq('posted', true).in('source_doc_no', paymentIds.slice(i, i + 150));
    if (companyId != null) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error) return { ok: false, reason: error.message };
    /* `reversed` filtered here, not in the query — the fake leaves it absent on a fresh row (payment-repost.ts). */
    for (const r of (data ?? []) as Array<{ source_doc_no: string; reversed: boolean | null }>) if (r.reversed !== true) ids.add(String(r.source_doc_no));
  }
  return { ok: true, ids };
}

/** Has finance confirmed this payment? Its receipt FORMAL = confirmed, with
    the money account it was confirmed onto. No FORMAL receipt but a live
    posted entry = confirmed under the old rule (`legacy`: posted at
    recording, before confirmation existed; no bank named). Otherwise not. */
export async function receiptConfirmation(
  sb: any,
  companyId: number | null,
  source: 'SOPAY' | 'SIPAY',
  paymentId: string,
): Promise<{ ok: true; confirmed: boolean; legacy: boolean; channelAccountCode: string | null } | { ok: false; reason: string }> {
  let q = sb.from('acc_official_receipts')
    .select('status, channel_account_code')
    .eq('payment_source', source).eq('payment_id', paymentId);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q.maybeSingle();
  if (error) return { ok: false, reason: error.message };
  const r = data as { status?: string; channel_account_code?: string | null } | null;
  if (r?.status === 'FORMAL') return { ok: true, confirmed: true, legacy: false, channelAccountCode: r.channel_account_code ?? null };
  const live = await livePostedIds(sb, companyId, source, [paymentId]);
  if (!live.ok) return live;
  const legacy = live.ids.has(paymentId);
  return { ok: true, confirmed: legacy, legacy, channelAccountCode: null };
}

/** Which of these payments finance has confirmed (a FORMAL receipt, or a live
    posted entry from before confirmation existed) — one read per 150 ids, for
    the readers that sum received money (the project limit, the Self-check,
    a cancelled order's credit). A null company reads across companies. */
export async function confirmedPaymentIds(
  sb: any,
  companyId: number | null,
  source: 'SOPAY' | 'SIPAY',
  paymentIds: string[],
): Promise<{ ok: true; ids: Set<string> } | { ok: false; reason: string }> {
  const ids = new Set<string>();
  for (let i = 0; i < paymentIds.length; i += 150) {
    let q = sb.from('acc_official_receipts')
      .select('payment_id')
      .eq('payment_source', source).eq('status', 'FORMAL')
      .in('payment_id', paymentIds.slice(i, i + 150));
    if (companyId != null) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error) return { ok: false, reason: error.message };
    for (const r of (data ?? []) as Array<{ payment_id: string }>) ids.add(String(r.payment_id));
  }
  const rest = paymentIds.filter((id) => !ids.has(id));
  if (rest.length === 0) return { ok: true, ids };
  const live = await livePostedIds(sb, companyId, source, rest);
  if (!live.ok) return live;
  for (const id of live.ids) ids.add(id);
  return { ok: true, ids };
}

/** A deleted payment's DRAFT receipt goes with it — a draft is not an official
    number, and confirming money that is gone must be impossible. A FORMAL one
    stays on file (the receipts check names it as a receipt whose payment is
    gone); its number is never re-used and it cannot be confirmed again. */
/** The DRAFT entry money waiting for the bank carries (acc/payments DRAFT_SOURCE; finance, 21 Dec 2026), thrown away:
    a draft booked nothing, so it is deleted, never reversed. Called when the payment is deleted, when an edit leaves
    nothing to draft, and when a draft cannot be posted in place. Best-effort and quiet. Spelled out here rather than
    imported: acc/payments reads this module. */
export async function discardDraftEntry(sb: any, source: 'SOPAY' | 'SIPAY', paymentId: string): Promise<void> {
  try {
    const { data, error } = await sb.from('journal_entries').select('id')
      .eq('source_type', `${source}_DRAFT`).eq('source_doc_no', paymentId).eq('posted', false);
    if (error) throw new Error(error.message);
    for (const je of (data ?? []) as Array<{ id: string }>) {
      const lines = await sb.from('journal_entry_lines').delete().eq('journal_entry_id', je.id);
      if (lines.error) throw new Error(lines.error.message);
      const head = await sb.from('journal_entries').delete().eq('id', je.id).eq('posted', false);
      if (head.error) throw new Error(head.error.message);
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[receipts] draft entry not discarded:', source, paymentId, e instanceof Error ? e.message : e);
  }
}

export async function dropDraftReceipt(sb: any, source: 'SOPAY' | 'SIPAY', paymentId: string): Promise<void> {
  await discardDraftEntry(sb, source, paymentId);
  const { error } = await sb.from('acc_official_receipts').delete()
    .eq('payment_source', source).eq('payment_id', paymentId).eq('status', 'DRAFT');
  // eslint-disable-next-line no-console
  if (error) console.error('[receipts] draft receipt of a deleted payment not removed:', source, paymentId, error.message);
}

/** An edited payment's DRAFT receipt follows it — amount, method, day — so
    what finance confirms is what the payment says. A FORMAL one is left as
    issued (the receipts check names a difference). */
export async function syncDraftReceipt(
  sb: any,
  source: 'SOPAY' | 'SIPAY',
  paymentId: string,
  p: { amountSen: number; method: string; paidAt: string | null },
): Promise<void> {
  const { error } = await sb.from('acc_official_receipts')
    .update({ amount_sen: p.amountSen, method: p.method, paid_at: (p.paidAt ?? '').slice(0, 10) || null })
    .eq('payment_source', source).eq('payment_id', paymentId).eq('status', 'DRAFT');
  // eslint-disable-next-line no-console
  if (error) console.error('[receipts] draft receipt of an edited payment not updated:', source, paymentId, error.message);
}

export type ConfirmBank = { code: string; name: string };

/** The banks finance may confirm customer money onto: the company's active
    money accounts, less the CASH account and every petty cash float's account
    — the company banks all customer cash, never keeps it in a drawer or float. */
export async function confirmBanks(
  sb: any,
  companyId: number,
): Promise<{ ok: true; banks: ConfirmBank[]; defaultCode: string } | { ok: false; reason: string }> {
  const [accts, floats] = await Promise.all([
    sb.from('accounts').select('account_code, account_name, acc_money, is_active').eq('company_id', companyId).eq('acc_money', true).order('account_code'),
    sb.from('petty_cash_floats').select('account_code').eq('company_id', companyId),
  ]);
  if (accts.error) return { ok: false, reason: accts.error.message };
  if (floats.error) return { ok: false, reason: floats.error.message };
  const roles = await resolveRoles(sb, companyId);
  const floatCodes = new Set(((floats.data ?? []) as Array<{ account_code: string | null }>).map((f) => String(f.account_code ?? '')));
  const banks = ((accts.data ?? []) as Array<{ account_code: string; account_name: string | null; is_active: boolean | null }>)
    .filter((a) => a.is_active === true && a.account_code !== roles.CASH && !floatCodes.has(a.account_code))
    .map((a) => ({ code: a.account_code, name: a.account_name ?? a.account_code }));
  return { ok: true, banks, defaultCode: roles.BANK_DEFAULT };
}

/** Why customer money may not be confirmed onto this account — null when it may. */
export async function confirmBankRefusal(
  sb: any,
  companyId: number,
  accountCode: string,
): Promise<{ ok: true; refusal: string | null } | { ok: false; reason: string }> {
  const roles = await resolveRoles(sb, companyId);
  if (accountCode === roles.CASH) {
    return { ok: true, refusal: `${accountCode} is the CASH account. Customer cash is banked: confirm it onto the bank it was deposited in.` };
  }
  const { data: floats, error: fErr } = await sb.from('petty_cash_floats').select('id').eq('company_id', companyId).eq('account_code', accountCode).limit(1);
  if (fErr) return { ok: false, reason: fErr.message };
  if (((floats ?? []) as unknown[]).length > 0) {
    return { ok: true, refusal: `${accountCode} is a petty cash float. Confirm customer money onto the bank it landed in.` };
  }
  const list = await confirmBanks(sb, companyId);
  if (!list.ok) return list;
  if (!list.banks.some((b) => b.code === accountCode)) {
    return { ok: true, refusal: `${accountCode} is not an active bank account. Choose the bank the money landed in.` };
  }
  return { ok: true, refusal: null };
}

/**
 * Find-or-create the receipt for a payment that exists in the ledgered
 * tables — the healing path for rows recorded before this module, or through
 * a writer that has no hook. Reads the payment row itself, so a caller needs
 * only the key.
 */
export async function ensureReceiptForPayment(
  sb: any,
  source: 'SOPAY' | 'SIPAY',
  paymentId: string,
  /* The caller's active company: a payment id from another company's books is
     refused before anything is written. null only for a caller that has
     already scoped the payment itself. */
  activeCompanyId: number | null,
): Promise<{ ok: true; id: number; orNumber: string; status: string } | { ok: false; reason: string }> {
  let existingQuery = sb.from('acc_official_receipts')
    .select('id, or_number, status')
    .eq('payment_source', source).eq('payment_id', paymentId);
  if (activeCompanyId !== null) existingQuery = existingQuery.eq('company_id', activeCompanyId);
  const { data: existing, error: exErr } = await existingQuery.maybeSingle();
  if (exErr) return { ok: false, reason: exErr.message };
  if (existing) {
    const cur = existing as { id: number; or_number: string; status: string };
    return { ok: true, id: cur.id, orNumber: cur.or_number, status: cur.status };
  }

  const table = source === 'SOPAY' ? 'mfg_sales_order_payments' : 'sales_invoice_payments';
  const cols = source === 'SOPAY'
    ? 'id, so_doc_no, paid_at, method, amount_sen, company_id, created_by'
    : 'id, sales_invoice_id, paid_at, method, amount_sen, company_id, created_by';
  let paymentQuery = sb.from(table).select(cols).eq('id', paymentId);
  if (activeCompanyId !== null) paymentQuery = paymentQuery.eq('company_id', activeCompanyId);
  const { data: payRaw, error: payErr } = await paymentQuery.maybeSingle();
  if (payErr) return { ok: false, reason: payErr.message };
  if (!payRaw) return { ok: false, reason: `payment ${source}:${paymentId} not found` };
  const pay = payRaw as Record<string, unknown>;
  /* Money moved from a cancelled order (docs/bugs/0927) was receipted when it
     was received; the moved row gets no receipt of its own. */
  if (String(pay.method ?? '') === 'converted') return { ok: false, reason: `payment ${source}:${paymentId} is money moved from a cancelled order — its receipt is on that order` };
  const companyId = Number(pay.company_id ?? 0);
  if (!companyId) return { ok: false, reason: `payment ${source}:${paymentId} carries no company` };

  const { data: coRaw, error: coErr } = await sb.schema('public').from('companies')
    .select('code').eq('id', companyId).maybeSingle();
  if (coErr) return { ok: false, reason: coErr.message };
  const companyCode = String((coRaw as { code?: string } | null)?.code ?? '');
  if (!companyCode) return { ok: false, reason: `company ${companyId} has no code` };

  return createReceiptForPayment(sb, {
    source,
    paymentId,
    companyId,
    companyCode,
    docNo: source === 'SOPAY' ? String(pay.so_doc_no ?? '') || null : String(pay.sales_invoice_id ?? '') || null,
    method: String(pay.method ?? ''),
    amountSen: Number(pay.amount_sen ?? 0),
    paidAt: String(pay.paid_at ?? '').slice(0, 10) || null,
    createdBy: (pay.created_by as string | null) ?? null,
  });
}

/**
 * Money matched in bank reconciliation → the receipts of the customer payments the matched entries hold turn FORMAL
 * on that bank (Houzs, 2026-11-09; brought over with its bank reconciliation, 14 Dec 2026). In The Conts a payment is
 * in the books only once finance has confirmed it, which is when its receipt turns formal, so this mostly finds them
 * formal already. BEST-EFFORT: a match never fails over a receipt.
 */
export async function formaliseReceiptsForBankMatch(
  sb: any,
  companyId: number,
  accountCode: string,
  jeNos: string[],
  actor: string | null,
): Promise<Array<{ paymentId: string; outcome: string }>> {
  if (jeNos.length === 0) return [];
  try {
    const { data, error } = await sb.from('v_gl_entries')
      .select('je_no, source_type, source_doc_no')
      .eq('company_id', companyId).eq('account_code', accountCode).in('je_no', jeNos);
    if (error) return [];
    const legs = (Array.isArray(data) ? data : []) as Array<{ je_no: string; source_type: string | null; source_doc_no: string | null }>;
    const seen = new Set<string>();
    const payments: Array<{ source: string; id: string }> = [];
    for (const je of jeNos) {
      for (const g of legs) {
        const source = String(g.source_type ?? '');
        const id = String(g.source_doc_no ?? '');
        if (g.je_no !== je || (source !== 'SOPAY' && source !== 'SIPAY') || !id || seen.has(`${source}:${id}`)) continue;
        seen.add(`${source}:${id}`);
        payments.push({ source, id });
      }
    }
    if (payments.length === 0) return [];
    const code = await companyCodeById(sb, companyId);
    if (!code) return [];
    return await formaliseReceiptsForSettlement(sb, companyId, code, payments, accountCode, actor);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[receipts] bank match formalise skipped:', e);
    return [];
  }
}

/**
 * Card money confirmed by merchant reconciliation → the payments' receipts
 * turn FORMAL on the acquirer's payout bank. BEST-EFFORT by design: the
 * settlement confirm must never fail over a receipt (the fee entry is the
 * money truth); a missing letter or absent receipt is reported, not thrown.
 */
export async function formaliseReceiptsForSettlement(
  sb: any,
  companyId: number,
  companyCode: string,
  payments: Array<{ source: string; id: string }>,
  bankAccountCode: string | null,
  actor: string | null,
): Promise<Array<{ paymentId: string; outcome: string }>> {
  const out: Array<{ paymentId: string; outcome: string }> = [];
  if (!bankAccountCode) return payments.map((p) => ({ paymentId: p.id, outcome: 'no_bank_configured' }));
  for (const p of payments) {
    const { data, error } = await sb.from('acc_official_receipts')
      .select('id, status')
      .eq('payment_source', p.source).eq('payment_id', p.id).maybeSingle();
    /* A blip is NOT "no receipt" — reported as its own outcome so the sweep's
       answer never lies about what it saw. */
    if (error) { out.push({ paymentId: p.id, outcome: 'read_failed' }); continue; }
    const r = data as { id: number; status: string } | null;
    if (!r) { out.push({ paymentId: p.id, outcome: 'no_receipt' }); continue; }
    if (r.status === 'FORMAL') { out.push({ paymentId: p.id, outcome: 'already_formal' }); continue; }
    const f = await formaliseReceipt(sb, { companyId, companyCode, receiptId: r.id, accountCode: bankAccountCode, actor });
    out.push({ paymentId: p.id, outcome: f.ok ? 'formalised' : f.status });
  }
  return out;
}
