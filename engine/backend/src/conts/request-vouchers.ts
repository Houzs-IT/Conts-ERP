/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;
export type PvRef = { id: string; pv_number: string; status: string; submitted_at: string | null; payment_request_id: string | null };
type PvLineRef = { pv_id: string; payment_request_id: string | null; amount_sen: number; project_id?: number | null };

const PV_COLS = 'id, pv_number, status, submitted_at, payment_request_id';
const CHUNK = 150;

async function inParts<T>(ids: string[], read: (part: string[]) => PromiseLike<{ data: unknown; error: { message?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await read(ids.slice(i, i + CHUNK));
    if (error) throw new Error(String(error.message ?? error));
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

export async function requestPayments(sb: Db, requestIds: string[]): Promise<{
  vouchers: Map<string, PvRef[]>; lines: Map<string, Array<PvLineRef & { pv: PvRef }>>;
}> {
  const ids = [...new Set(requestIds)];
  const vouchers = new Map<string, PvRef[]>();
  const lines = new Map<string, Array<PvLineRef & { pv: PvRef }>>();
  if (ids.length === 0) return { vouchers, lines };
  const named = await inParts<PvRef>(ids, part => sb.from('payment_vouchers').select(PV_COLS).in('payment_request_id', part));
  const lineHits = await inParts<PvLineRef>(ids, part => sb.from('payment_voucher_lines').select('pv_id, payment_request_id, amount_sen, project_id').in('payment_request_id', part));
  const known = new Map(named.map(p => [p.id, p]));
  const missing = [...new Set(lineHits.map(l => l.pv_id))].filter(id => !known.has(id));
  for (const p of await inParts<PvRef>(missing, part => sb.from('payment_vouchers').select(PV_COLS).in('id', part))) known.set(p.id, p);
  const ownLines = await inParts<PvLineRef>(named.map(p => p.id), part => sb.from('payment_voucher_lines').select('pv_id, payment_request_id, amount_sen, project_id').in('pv_id', part));
  const add = (q: string, l: PvLineRef, pv: PvRef) => {
    lines.set(q, [...(lines.get(q) ?? []), { ...l, pv }]);
    const vs = vouchers.get(q) ?? [];
    if (!vs.some(v => v.id === pv.id)) vouchers.set(q, [...vs, pv]);
  };
  for (const l of ownLines) {
    const pv = known.get(l.pv_id);
    if (!pv) continue;
    if (l.payment_request_id) continue;
    if (pv.payment_request_id) add(pv.payment_request_id, l, pv);
  }
  for (const l of lineHits) {
    const pv = known.get(l.pv_id);
    if (pv && l.payment_request_id) add(l.payment_request_id, l, pv);
  }
  for (const pv of named) {
    if (!pv.payment_request_id) continue;
    const vs = vouchers.get(pv.payment_request_id) ?? [];
    if (!vs.some(v => v.id === pv.id)) vouchers.set(pv.payment_request_id, [...vs, pv]);
  }
  return { vouchers, lines };
}

export async function postedPaid(sb: Db, requestIds: string[]): Promise<Map<string, number>> {
  const { lines } = await requestPayments(sb, requestIds);
  const out = new Map<string, number>();
  for (const [q, ls] of lines) out.set(q, ls.filter(l => l.pv.status === 'POSTED').reduce((n, l) => n + Number(l.amount_sen), 0));
  return out;
}
