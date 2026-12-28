import { goLiveMoneyOf } from '../../acc/reno-paid-before-golive';
import { soOrderPaidSen, soPaidInputsOf } from '../shared/so-outstanding';
import { creditNotesBySi } from './si-credit-notes';

export interface AllocatableInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  status: string;
  totalSen: number;
  ownPaidSen: number;
  creditedSen?: number;
}

/* An invoice that cannot take money must not absorb any of the order's.
   CANCELLED is dead (the SI route refuses a payment on it, `not_payable`) and a
   DRAFT has posted no revenue and is refused the same way — letting either
   absorb a slice would hide that money from the invoice that can actually use
   it. The remaining statuses (SENT / PARTIALLY_PAID / PAID / OVERDUE) are all
   live documents; a PAID one simply has nothing left to absorb, which the
   outstanding term below handles on its own. */
const INELIGIBLE_STATUSES = new Set(['CANCELLED', 'DRAFT']);

export function absorbsOrderDeposit(status: string | null | undefined): boolean {
  return !INELIGIBLE_STATUSES.has((status ?? '').trim().toUpperCase());
}

/**
 * The allocation ORDER, and it is deliberately not `created_at`.
 *
 * `invoice_date` first because that is the date the office reads and the one
 * the owner's rule is phrased in ("第一张发票"), then `invoice_number` — which
 * is unique per company and monthly-minted zero-padded (`HC-SI-2608-004`), so
 * lexicographic order on the whole string is chronological across months too.
 * The pair is therefore a TOTAL order: no two rows can tie, so the same inputs
 * always produce the same slices. `created_at` was rejected because two
 * invoices converted from the same delivery in one action carry timestamps that
 * can genuinely be equal, which would leave the split up to row order.
 *
 * A null `invoice_date` sorts LAST so a dated invoice is never overtaken by an
 * undated one.
 */
export function sortForAllocation(rows: AllocatableInvoice[]): AllocatableInvoice[] {
  return [...rows].sort((a, b) => {
    const da = a.invoiceDate ?? '';
    const db = b.invoiceDate ?? '';
    if (da !== db) {
      if (!da) return 1;
      if (!db) return -1;
      return da < db ? -1 : 1;
    }
    return a.invoiceNumber < b.invoiceNumber ? -1 : a.invoiceNumber > b.invoiceNumber ? 1 : 0;
  });
}

/**
 * Split `orderCollectedSen` across the order's invoices, earliest first.
 *
 * THE RULE (21 Nov 2026, replacing the order-level max of decision C4): money
 * taken on the order and money taken on an invoice are different receipts and
 * both count, once each. Nothing is subtracted from the order's pool first.
 *
 * Why C4's `pool = max(0, order paid - invoice receipts)` went: the ERP never
 * keys an order deposit again on the invoice (the invoice already shows the
 * deposit applied, and no code path copies it), so every invoice receipt is new
 * money. Subtracting it made a receipt on instalment 2 take the deposit off
 * instalment 1 (click sweep F28/F31): the customer paid RM 340 and every screen
 * said RM 240.
 *
 * Each eligible invoice then absorbs `min(what is left, what it still owes)`,
 * where "what it still owes" is its own total less its own receipts and less
 * what credit notes knocked off it. Money already taken ON the invoice is
 * therefore never displaced by the order's.
 *
 * Guarantees, pinned by `si-order-deposit.test.ts`:
 *   · every slice is >= 0, and <= that invoice's own outstanding;
 *   · the slices sum to `min(order collected, sum of eligible outstanding)`;
 *   · an ineligible invoice always gets 0.
 *
 * Everything is integer sen and every term is a subtraction of integers, so
 * there is no rounding to direct anywhere — the invariant test asserts that
 * rather than trusting it.
 */
export function allocateOrderDeposit(
  orderCollectedSen: number,
  invoices: AllocatableInvoice[],
): Map<string, number> {
  const out = new Map<string, number>();
  let remaining = Math.max(0, Math.trunc(Number.isFinite(orderCollectedSen) ? orderCollectedSen : 0));
  for (const inv of sortForAllocation(invoices)) {
    if (!absorbsOrderDeposit(inv.status)) { out.set(inv.id, 0); continue; }
    const credited = Math.max(0, Math.trunc(Number.isFinite(inv.creditedSen) ? Number(inv.creditedSen) : 0));
    const outstanding = Math.max(0, Math.trunc(inv.totalSen) - Math.trunc(inv.ownPaidSen) - credited);
    const take = Math.min(remaining, outstanding);
    out.set(inv.id, take);
    remaining -= take;
  }
  return out;
}

export interface OrderDepositTransaction {
  id: string;
  paid_at: string | null;
  method: string | null;
  amount_sen: number;
  account_sheet: string | null;
  note: string | null;
}

export interface OrderDepositForInvoice {
  so_doc_no: string;
  order_collected_sen: number;
  autocount_sen: number;
  applied_sen: number;
  transactions: OrderDepositTransaction[];
}

/** What each renovation contract among `orders` was paid in AutoCount less what AutoCount had billed. Throws on a read
    that fails: money that could not be read is not money that was never paid. */
async function autocountAheadOf(sb: Parameters<typeof goLiveMoneyOf>[0], companyId: number, orders: ReadonlyArray<Record<string, unknown>>): Promise<Map<string, number>> {
  const reno = orders.filter((o) => o.so_kind === 'RENOVATION').map((o) => String(o.doc_no));
  return new Map([...await goLiveMoneyOf(sb, companyId, reno)].map(([doc, m]) => [doc, m.aheadSen]));
}

type ReadResult =
  | { ok: true; deposit: OrderDepositForInvoice | null }
  | { ok: false; reason: string };

const SIBLING_COLS = 'id, invoice_number, invoice_date, status, total_sen, paid_sen';

/**
 * Gather everything the allocation needs for ONE order and run it.
 *
 * `companyId` is REQUIRED and not optional on purpose: `so_doc_no` proves a row
 * sits on that document, never that the document is in your books (CLAUDE.md,
 * company-scope rule (b)). Passing it as `null` is a decision — "no company
 * known" — and refuses rather than reading across the tenant boundary.
 *
 * Fails LOUD, never silently: any read error comes back `ok: false` so the
 * caller decides. Folding a failed read into "the order collected nothing"
 * would tell the office to chase money that is already in the drawer, which is
 * the exact bug this module exists to end. The one exception is the invoices'
 * credit notes: unread, they come back `credits: null` and the split runs as if
 * none were knocked off — the earlier invoices then absorb more and the later
 * ones show MORE outstanding, the direction this may be wrong in.
 */
export async function readOrderDeposit(
  sb: any,
  soDocNo: string,
  companyId: number | null,
): Promise<{ ok: true; slices: Map<string, number>; collectedSen: number; autocountSen: number; transactions: OrderDepositTransaction[]; credits: Map<string, number> | null } | { ok: false; reason: string }> {
  if (companyId == null) return { ok: false, reason: 'no active company' };

  const { data: soRow, error: soErr } = await sb
    .from('mfg_sales_orders')
    .select('doc_no, company_id, so_kind, total_revenue_sen, deposit_sen')
    .eq('doc_no', soDocNo)
    .eq('company_id', companyId)
    .maybeSingle();
  if (soErr) return { ok: false, reason: `order header: ${soErr.message}` };
  if (!soRow) return { ok: true, slices: new Map(), collectedSen: 0, autocountSen: 0, transactions: [], credits: new Map() };

  const [pays, sibs] = await Promise.all([
    sb.from('mfg_sales_order_payments')
      .select('id, paid_at, method, amount_sen, account_sheet, note, is_deposit')
      .eq('so_doc_no', soDocNo)
      .order('paid_at', { ascending: true }),
    sb.from('sales_invoices')
      .select(SIBLING_COLS)
      .eq('so_doc_no', soDocNo)
      .eq('company_id', companyId),
  ]);
  if (pays.error) return { ok: false, reason: `order payments: ${pays.error.message}` };
  if (sibs.error) return { ok: false, reason: `order invoices: ${sibs.error.message}` };

  const payRows = (pays.data ?? []) as Array<OrderDepositTransaction & { is_deposit?: boolean | null }>;
  const ledgerPaidSen = payRows.reduce((s, p) => s + Number(p.amount_sen ?? 0), 0);
  const depositInLedger = payRows.some((p) => p.is_deposit === true);
  let autocountSen: number;
  try {
    autocountSen = (await autocountAheadOf(sb, companyId, [soRow as Record<string, unknown>])).get(soDocNo) ?? 0;
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
  /* The SO's OWN rule for "what has this order collected", imported rather than
     re-derived. A second implementation of a money rule is how the order screen
     and the invoice screen start disagreeing quietly — the whole reason
     shared/so-outstanding.ts exists. It is also what carries the LEGACY header
     deposit (an order migrated from AutoCount whose deposit never became a
     ledger row), which a bare SUM over the payments table would miss. */
  const collectedSen = Math.max(0, autocountSen + soOrderPaidSen(
    soPaidInputsOf(soRow as Record<string, unknown>, ledgerPaidSen, depositInLedger, 0),
  ));

  const sibRows = (sibs.data ?? []) as Array<Record<string, unknown>>;
  const credited = await creditNotesBySi(sb, companyId, sibRows.map((r) => String(r.id)));
  if (!credited.ok) {
    /* eslint-disable-next-line no-console */
    console.error('[si-order-deposit] credit-note read failed — the split runs as if none were knocked off:', soDocNo, credited.reason);
  }
  const credits = credited.ok ? credited.bySi : null;
  const invoices: AllocatableInvoice[] = sibRows.map((r) => ({
    id: String(r.id),
    invoiceNumber: String(r.invoice_number ?? ''),
    invoiceDate: (r.invoice_date as string | null) ?? null,
    status: String(r.status ?? ''),
    totalSen: Number(r.total_sen ?? 0),
    ownPaidSen: Number(r.paid_sen ?? 0),
    creditedSen: credits?.get(String(r.id)) ?? 0,
  }));

  return {
    ok: true,
    slices: allocateOrderDeposit(collectedSen, invoices),
    collectedSen,
    autocountSen,
    transactions: payRows.map(({ is_deposit: _d, ...t }) => t),
    credits,
  };
}

export async function readOrderDepositForInvoice(
  sb: any,
  invoice: { id: string; so_doc_no?: string | null; company_id?: number | null },
): Promise<ReadResult> {
  const soDocNo = invoice.so_doc_no ?? null;
  if (!soDocNo) return { ok: true, deposit: null };
  const r = await readOrderDeposit(sb, soDocNo, invoice.company_id ?? null);
  if (!r.ok) return r;
  const wentToAutocount = r.autocountSen < 0 && r.transactions.length > 0;
  if (r.collectedSen <= 0 && !wentToAutocount) return { ok: true, deposit: null };
  return {
    ok: true,
    deposit: {
      so_doc_no: soDocNo,
      order_collected_sen: r.collectedSen,
      autocount_sen: r.autocountSen,
      applied_sen: r.slices.get(invoice.id) ?? 0,
      transactions: r.transactions,
    },
  };
}

export function siStatusFor(current: string, totalSen: number, settledSen: number): string | null {
  /* LEAK GUARD (DRAFT) — never auto-advance a DRAFT invoice's status off the
     payments rollup. A DRAFT stays DRAFT until it is explicitly confirmed; the
     ladder below would otherwise silently flip it to SENT on a line edit.
     CANCELLED is likewise frozen. */
  if (current === 'CANCELLED' || current === 'DRAFT') return null;
  if (settledSen >= totalSen && totalSen > 0) return 'PAID';
  if (settledSen > 0) return 'PARTIALLY_PAID';
  return 'SENT';
}

export async function recomputeSiPaid(sb: any, salesInvoiceId: string): Promise<void> {
  const so = await rollSiPaid(sb, salesInvoiceId);
  if (so) {
    const { data, error } = await sb.from('sales_invoices').select('id').eq('so_doc_no', so.doc).eq('company_id', so.companyId);
    if (error) {
      /* eslint-disable-next-line no-console */
      console.error('[si-recompute-paid] sibling read failed — sibling statuses left stale:', so.doc, error.message);
      return;
    }
    for (const r of (data ?? []) as Array<{ id: string }>) if (r.id !== salesInvoiceId) await rollSiPaid(sb, r.id);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped like every reader in this file
async function rollSiPaid(sb: any, salesInvoiceId: string): Promise<{ doc: string; companyId: number } | null> {
  const { data: pays, error: paysErr } = await sb.from('sales_invoice_payments')
    .select('amount_sen').eq('sales_invoice_id', salesInvoiceId);
  /* A failed READ is not an unpaid invoice. `?? []` folded a transient blip into
     paid = 0, which does not merely understate paid_sen — it drives the status
     ladder below, so a fully PAID invoice silently reverted to SENT and re-entered
     the AR chase. An invoice that genuinely has no payments resolves error === null
     with data === [], and MUST still fall through to write paid = 0. */
  if (paysErr) {
    /* eslint-disable-next-line no-console */
    console.error('[si-recompute-paid] payments read failed — paid/status left unchanged:', salesInvoiceId, paysErr.message);
    return null;
  }
  const paid = (pays ?? []).reduce((s: number, p: { amount_sen: number }) => s + Number(p.amount_sen ?? 0), 0);
  const { data: cur, error: curErr } = await sb.from('sales_invoices')
    .select('total_sen, status, so_doc_no, company_id').eq('id', salesInvoiceId).maybeSingle();
  /* Distinct from `!cur` below: that is a genuinely missing invoice (error null,
     data null). This is "we could not find out", and the status ladder must not
     run on a total_sen we never read. */
  if (curErr) {
    /* eslint-disable-next-line no-console */
    console.error('[si-recompute-paid] header read failed — paid/status left unchanged:', salesInvoiceId, curErr.message);
    return null;
  }
  if (!cur) return null;
  const c0 = cur as { total_sen: number; status: string; so_doc_no: string | null; company_id: number | null };

  /* The order's deposit counts as settled, so the STATUS the office reads
     agrees with the outstanding figure the screen shows. Same fail-closed
     contract as the two reads above and for the same reason: on a read error we
     do not know how much of this invoice is settled, and guessing 0 is the
     reversion-to-SENT incident recorded above wearing a different hat. So the
     paid_sen write (which we DID read) still lands, and the status is left
     exactly as it was for the next successful roll to fix. */
  let deposit = 0;
  let depositUnknown = false;
  let credited: number | null = null;
  if (c0.so_doc_no) {
    const d = await readOrderDeposit(sb, c0.so_doc_no, c0.company_id ?? null);
    if (d.ok) {
      deposit = d.slices.get(salesInvoiceId) ?? 0;
      credited = d.credits ? (d.credits.get(salesInvoiceId) ?? 0) : null;
    } else {
      depositUnknown = true;
      /* eslint-disable-next-line no-console */
      console.error('[si-recompute-paid] order deposit read failed — status left unchanged:', salesInvoiceId, d.reason);
    }
  } else {
    const read = c0.company_id == null ? null : await creditNotesBySi(sb, c0.company_id, [salesInvoiceId]);
    credited = read === null ? 0 : read.ok ? (read.bySi.get(salesInvoiceId) ?? 0) : null;
  }
  if (credited === null && !depositUnknown) {
    /* eslint-disable-next-line no-console */
    console.error('[si-recompute-paid] credit-note read failed — status left unchanged:', salesInvoiceId);
  }

  const updates: Record<string, unknown> = { paid_sen: paid, updated_at: new Date().toISOString() };
  if (!depositUnknown && credited !== null) {
    const next = siStatusFor(c0.status, Number(c0.total_sen ?? 0), paid + deposit + credited);
    if (next) {
      updates.status = next;
      if (next === 'PAID') updates.paid_at = new Date().toISOString();
    }
  }
  const { error: updErr } = await sb.from('sales_invoices').update(updates).eq('id', salesInvoiceId);
  if (updErr) {
    /* eslint-disable-next-line no-console */
    console.error('[si-recompute-paid] paid/status update failed — left STALE:', salesInvoiceId, updErr.message);
  }
  return c0.so_doc_no && c0.company_id != null ? { doc: c0.so_doc_no, companyId: Number(c0.company_id) } : null;
}

/**
 * Re-roll every invoice raised off ONE order.
 *
 * Called from the ORDER's payment writer, because the deposit now decides an
 * invoice's status: without this the invoice screen would be right the moment
 * you opened it and the invoice LIST — which reads the persisted status — would
 * still say the customer owes everything until somebody happened to touch the
 * invoice. Best-effort and never throws, exactly like the AutoCount enqueue and
 * the GL posting it sits beside; a failure leaves stale status, which the next
 * roll self-heals.
 */
export async function recomputeSiPaidForOrder(sb: any, soDocNo: string, companyId: number | null): Promise<void> {
  if (!soDocNo || companyId == null) return;
  const { data, error } = await sb.from('sales_invoices')
    .select('id').eq('so_doc_no', soDocNo).eq('company_id', companyId);
  if (error) {
    /* eslint-disable-next-line no-console */
    console.error('[si-recompute-paid] order fan-out read failed — invoice statuses left stale:', soDocNo, error.message);
    return;
  }
  for (const r of (data ?? []) as Array<{ id: string }>) {
    await rollSiPaid(sb, r.id);
  }
}

export async function stampOrderDeposit(
  sb: any,
  rows: unknown,
  companyId: number | null,
): Promise<void> {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const list = rows as Array<Record<string, unknown>>;
  for (const r of list) { r.so_deposit_applied_sen = null; r.credit_notes_sen = null; }
  if (companyId == null) return;

  const soDocNos = [...new Set(
    list.map((r) => r.so_doc_no as string | null).filter((d): d is string => !!d),
  )];

  const reads = soDocNos.length === 0 ? null : await Promise.all([
    sb.from('mfg_sales_orders')
      .select('doc_no, so_kind, total_revenue_sen, deposit_sen')
      .in('doc_no', soDocNos).eq('company_id', companyId),
    sb.from('mfg_sales_order_payments')
      .select('so_doc_no, amount_sen, is_deposit').in('so_doc_no', soDocNos),
    sb.from('sales_invoices')
      .select(`so_doc_no, ${SIBLING_COLS}`)
      .in('so_doc_no', soDocNos).eq('company_id', companyId),
  ]);
  const failed = reads ? (reads[0].error ?? reads[1].error ?? reads[2].error ?? null) : null;
  if (failed) {
    /* eslint-disable-next-line no-console */
    console.error('[si-order-deposit] list stamp failed — rows keep the un-adjusted outstanding:', failed.message);
  }
  const sibRows = reads && !failed ? (reads[2].data ?? []) as Array<Record<string, unknown>> : [];

  const credited = await creditNotesBySi(sb, companyId, [...list, ...sibRows].map((r) => String(r.id ?? '')));
  if (!credited.ok) {
    /* eslint-disable-next-line no-console */
    console.error('[si-order-deposit] credit-note stamp failed — rows keep the un-adjusted outstanding:', credited.reason);
  } else {
    for (const r of list) r.credit_notes_sen = absorbsOrderDeposit(r.status as string | null) ? (credited.bySi.get(String(r.id)) ?? 0) : 0;
  }
  const creditOf = (id: string): number => (credited.ok ? (credited.bySi.get(id) ?? 0) : 0);

  if (failed) return;
  if (!reads) {
    for (const r of list) r.so_deposit_applied_sen = 0;
    return;
  }
  const [sos, pays] = reads;
  const orders = (sos.data ?? []) as Array<Record<string, unknown>>;

  let autocountAhead: Map<string, number> | null = null;
  try {
    autocountAhead = await autocountAheadOf(sb, companyId, orders);
  } catch (e) {
    /* eslint-disable-next-line no-console */
    console.error("[si-order-deposit] AutoCount's payments were not read — renovation rows keep the un-adjusted outstanding:", e);
  }

  const ledgerByDoc = new Map<string, { sum: number; hasDeposit: boolean }>();
  for (const p of (pays.data ?? []) as Array<{ so_doc_no: string; amount_sen: number; is_deposit?: boolean | null }>) {
    const cur = ledgerByDoc.get(p.so_doc_no) ?? { sum: 0, hasDeposit: false };
    cur.sum += Number(p.amount_sen ?? 0);
    if (p.is_deposit === true) cur.hasDeposit = true;
    ledgerByDoc.set(p.so_doc_no, cur);
  }

  const invoicesByDoc = new Map<string, AllocatableInvoice[]>();
  for (const r of sibRows) {
    const doc = (r.so_doc_no as string | null) ?? '';
    if (!doc) continue;
    const bucket = invoicesByDoc.get(doc) ?? [];
    bucket.push({
      id: String(r.id),
      invoiceNumber: String(r.invoice_number ?? ''),
      invoiceDate: (r.invoice_date as string | null) ?? null,
      status: String(r.status ?? ''),
      totalSen: Number(r.total_sen ?? 0),
      ownPaidSen: Number(r.paid_sen ?? 0),
      creditedSen: creditOf(String(r.id)),
    });
    invoicesByDoc.set(doc, bucket);
  }

  const applied = new Map<string, number>();
  const unread = new Set<string>();
  for (const so of orders) {
    const doc = (so.doc_no as string | null) ?? '';
    if (!doc) continue;
    if (autocountAhead === null && so.so_kind === 'RENOVATION') { unread.add(doc); continue; }
    const led = ledgerByDoc.get(doc) ?? { sum: 0, hasDeposit: false };
    const collected = (autocountAhead?.get(doc) ?? 0) + soOrderPaidSen(soPaidInputsOf(so, led.sum, led.hasDeposit, 0));
    for (const [id, take] of allocateOrderDeposit(collected, invoicesByDoc.get(doc) ?? [])) {
      applied.set(id, take);
    }
  }

  for (const r of list) {
    if (unread.has(String(r.so_doc_no ?? ''))) continue;
    r.so_deposit_applied_sen = applied.get(String(r.id)) ?? 0;
  }
}
