// Conts only (not part of Houzs's code): the AP invoices of a payment request split into two (finance, 24 Dec 2026: "provide
// me the option to split bill, so that i can create 2 ap invoices"). Two invoices sent under one request are booked as two
// bills, each naming the request (ap_invoices.payment_request_id) and its part (request_part 1 or 2, migration 0546); the
// request's own ap_invoice_id stays on one of them. A bill that is not a part has no request_part, and nothing here
// touches it. Every reader that asks "which bills is this request paid through" beyond ap_invoice_id asks here.
import { mapBounded } from '../scm/lib/concurrency';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;
export type SplitBill = { id: string; invoice_number: string; status: string; provisional: boolean | null; total_sen: number; paid_sen: number | null; payment_request_id: string; request_part: number };

const COLS = 'id, invoice_number, status, provisional, total_sen, paid_sen, payment_request_id, request_part';
const CHUNK = 150;

/** The live (not cancelled) parts of each request that was split, in order; no entry for a request that was not, or whose
 *  parts are all cancelled. Throws on a failed read. */
export async function splitBillsOf(sb: Db, requestIds: string[]): Promise<Map<string, SplitBill[]>> {
  const out = new Map<string, SplitBill[]>();
  const ids = [...new Set(requestIds)];
  const parts = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK));
  const read = await mapBounded(parts, 4, async part => sb.from('ap_invoices').select(COLS).in('payment_request_id', part).in('request_part', [1, 2]));
  for (const { data, error } of read) {
    if (error) throw new Error(String(error.message ?? error));
    for (const b of (data ?? []) as SplitBill[]) {
      if (b.status !== 'CANCELLED') out.set(b.payment_request_id, [...(out.get(b.payment_request_id) ?? []), b]);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.request_part - b.request_part);
  return out;
}

/** The request each of these bills is a part of, by bill; bills that are no part are left out. Throws on a failed read. */
export async function requestOfParts(sb: Db, billIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(billIds)];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await sb.from('ap_invoices').select('id, payment_request_id, request_part').in('id', ids.slice(i, i + CHUNK)).in('request_part', [1, 2]);
    if (error) throw new Error(String(error.message ?? error));
    for (const b of (data ?? []) as Array<{ id: string; payment_request_id: string | null }>) if (b.payment_request_id) out.set(b.id, b.payment_request_id);
  }
  return out;
}

/** Two parts as the one bill a request's status is worked out from (payment-requests.ts linkedRequestStatus): paid when
 *  both are, and what both have been paid. */
export function partsAsOne(parts: ReadonlyArray<Pick<SplitBill, 'status' | 'paid_sen'>>): { status: string; paidSen: number } {
  return {
    status: parts.every(p => p.status === 'PAID') ? 'PAID' : 'POSTED',
    paidSen: parts.reduce((n, p) => n + Number(p.paid_sen ?? 0), 0),
  };
}
