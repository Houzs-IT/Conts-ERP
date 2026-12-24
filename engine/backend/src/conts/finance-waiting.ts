import { requestPayments } from './request-vouchers';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

export async function stillWaiting<T extends { id: string; ap_invoice_id: string | null; parent_request_id?: string | null }>(sb: Db, rows: T[]): Promise<T[]> {
  if (rows.length === 0) return [];
  const billIds = [...new Set(rows.filter(r => !r.parent_request_id).map(r => r.ap_invoice_id).filter((x): x is string => !!x))];
  const balanceBills = [...new Set(rows.filter(r => r.parent_request_id).map(r => r.ap_invoice_id).filter((x): x is string => !!x))];
  const [pays, bills, drafts] = await Promise.all([
    requestPayments(sb, rows.map(r => r.id)),
    billIds.length ? sb.from('ap_invoices').select('id, status').in('id', billIds) : Promise.resolve({ data: [], error: null }),
    billDraftVouchers(sb, balanceBills),
  ]);
  if (bills.error) throw new Error(bills.error.message);
  const liveBill = new Set(((bills.data ?? []) as Array<{ id: string; status: string }>).filter(b => b.status !== 'CANCELLED').map(b => b.id));
  return rows.filter(r => !(!r.parent_request_id && r.ap_invoice_id && liveBill.has(r.ap_invoice_id))
    && !(r.parent_request_id && r.ap_invoice_id && (drafts.get(r.ap_invoice_id) ?? []).length > 0) && !(pays.vouchers.get(r.id) ?? []).some(v => v.status !== 'CANCELLED'));
}

/** The unposted (draft, prepared or checked) vouchers paying each bill, by bill id: an AP Payment ticks the bill
 *  (pv_allocations), it names no request. An advance applied to it is not a voucher paying it. Throws on a failed read. */
export async function billDraftVouchers(sb: Db, billIds: string[]): Promise<Map<string, Array<{ id: string; pvNumber: string }>>> {
  const out = new Map<string, Array<{ id: string; pvNumber: string }>>();
  if (billIds.length === 0) return out;
  const { data: allocs, error } = await sb.from('pv_allocations').select('pv_id, ap_invoice_id, amount_sen, from_advance').in('ap_invoice_id', billIds);
  if (error) throw new Error(error.message);
  const hits = ((allocs ?? []) as Array<{ pv_id: string; ap_invoice_id: string; amount_sen: number; from_advance: boolean | null }>)
    .filter(a => a.from_advance !== true && Number(a.amount_sen) > 0);
  const pvIds = [...new Set(hits.map(a => a.pv_id))];
  if (pvIds.length === 0) return out;
  const { data: pvs, error: e2 } = await sb.from('payment_vouchers').select('id, pv_number, status').in('id', pvIds).eq('status', 'DRAFT');
  if (e2) throw new Error(e2.message);
  const draft = new Map(((pvs ?? []) as Array<{ id: string; pv_number: string }>).map(p => [p.id, p.pv_number]));
  for (const a of hits) {
    const no = draft.get(a.pv_id);
    if (!no) continue;
    const list = out.get(a.ap_invoice_id) ?? [];
    if (!list.some(v => v.id === a.pv_id)) list.push({ id: a.pv_id, pvNumber: no });
    out.set(a.ap_invoice_id, list);
  }
  return out;
}

export const CLAIM_WAITING_STATUSES = ['HANDED_IN', 'CHECKED'] as const;
