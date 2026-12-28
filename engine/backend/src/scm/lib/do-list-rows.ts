import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import { canViewScmFinance } from './houzs-perms';
import { resolveDoHeaderSources, resolveDoSourceSos } from './source-po-trace';

export type DoListRowDeps = {
  computeDoLifecycle: (sb: unknown, ids: string[]) => Promise<Map<string, 'shipped' | 'invoiced' | 'returned'>>;
  financeKeys: readonly string[];
};
type DoLifecycle = 'shipped' | 'invoiced' | 'returned';

export async function buildDoListRows(
  sb: Variables['supabase'],
  c: Context<{ Bindings: Env; Variables: Variables }>,
  rows: Array<{ id: string } & Record<string, unknown>>,
  deps: DoListRowDeps,
): Promise<Array<{ id: string } & Record<string, unknown>>> {
  const computeDoLifecycle = deps.computeDoLifecycle;
  const DO_FINANCE_KEYS = deps.financeKeys;
  const childIds = new Set<string>();
  const invoicedSiByDo = new Map<string, Set<string>>();
  const returnedDrByDo = new Map<string, Set<string>>();
  let lifecycleByDo = new Map<string, DoLifecycle>();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const [drRes, siRes, lc] = await Promise.all([
      sb.from('delivery_returns').select('delivery_order_id, return_number').in('delivery_order_id', ids).neq('status', 'CANCELLED'),
      sb.from('sales_invoices').select('delivery_order_id, invoice_number').in('delivery_order_id', ids).neq('status', 'CANCELLED'),
      computeDoLifecycle(sb, ids),
    ]);
    lifecycleByDo = lc;
    for (const d of ((drRes.data ?? []) as Array<{ delivery_order_id: string | null; return_number: string | null }>)) {
      if (!d.delivery_order_id) continue;
      childIds.add(d.delivery_order_id);
      if (d.return_number) {
        const set = returnedDrByDo.get(d.delivery_order_id) ?? new Set<string>();
        set.add(d.return_number);
        returnedDrByDo.set(d.delivery_order_id, set);
      }
    }
    for (const s of ((siRes.data ?? []) as Array<{ delivery_order_id: string | null; invoice_number: string | null }>)) {
      if (!s.delivery_order_id) continue;
      childIds.add(s.delivery_order_id);
      if (s.invoice_number) {
        const set = invoicedSiByDo.get(s.delivery_order_id) ?? new Set<string>();
        set.add(s.invoice_number);
        invoicedSiByDo.set(s.delivery_order_id, set);
      }
    }
  }
  const sortedNos = (set: Set<string> | undefined): string[] =>
    set ? [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
  const soProcByDoc = new Map<string, string | null>();
  {
    const soDocNos = [...new Set(rows.map((r) => r.so_doc_no as string | null).filter((d): d is string => !!d))];
    if (soDocNos.length > 0) {
      const { data: soRows } = await sb.from('mfg_sales_orders')
        .select('doc_no, processing_date').in('doc_no', soDocNos);
      for (const s of ((soRows ?? []) as Array<{ doc_no: string | null; processing_date: string | null }>)) {
        if (s.doc_no) soProcByDoc.set(s.doc_no, s.processing_date ?? null);
      }
    }
  }
  const sourceTraceByDo = rows.length > 0
    ? await resolveDoHeaderSources(sb, rows.map((r) => r.id))
    : new Map<string, { pos: string[]; adjQty: number }>();
  const sourceSosByDo = rows.length > 0
    ? await resolveDoSourceSos(sb, rows.map((r) => r.id))
    : new Map<string, string[]>();
  /* Finance gate — cost / margin / per-category subtotals reach ONLY a
     finance-viewer; stripped from every row otherwise. */
  const showFinance = canViewScmFinance(c);
  const deliveryOrders = rows.map((r) => {
    const row: Record<string, unknown> = {
      ...r,
      has_children: childIds.has(r.id),
      lifecycle_state: lifecycleByDo.get(r.id) ?? 'shipped',
      so_processing_date: soProcByDoc.get((r.so_doc_no as string | null) ?? '') ?? null,
      source_pos: sourceTraceByDo.get(r.id)?.pos ?? [],
      source_sos: sourceSosByDo.get(r.id) ?? [],
      source_adj: (sourceTraceByDo.get(r.id)?.adjQty ?? 0) > 0,
      invoiced_si_nos: sortedNos(invoicedSiByDo.get(r.id)),
      return_nos: sortedNos(returnedDrByDo.get(r.id)),
    };
    if (!showFinance) for (const k of DO_FINANCE_KEYS) delete row[k];
    return row;
  });
  return deliveryOrders as Array<{ id: string } & Record<string, unknown>>;
}
