/* What the "create from" screens read of an order they convert (owner, 29 Dec 2026: a person sees only their own
   records). Whoever may create the new document reads any order it can come from, as before. Anyone else reaches these
   addresses only because the page opens on Sales orders view, so they get the orders they may see and no others.
   Mounted after the area guard and before the router, while c.get('user') is still the signed-in person. */
import type { Context, MiddlewareHandler, Next } from 'hono';
import type { Env, Variables } from '../env';
import { chunkIn } from '../lib/paginate-all';
import { salesOrderHidden, visibleSalesOrders } from '../lib/sales-doc-scope';
import { scmAreaAllows } from './area-guard';
import { supabaseAuth } from './auth';

type E = { Bindings: Env; Variables: Variables };
type Line = { docNo?: string; deliveryOrderId?: string };

/** GET .../so-source/:docNo: one order's customer and address. */
export const soSourceScope = (area: string): MiddlewareHandler<E> => async (c, next) => {
  if (scmAreaAllows(c.get('user'), area)) return next();
  await supabaseAuth(c, async () => {
    if (await salesOrderHidden(c, c.req.param('docNo'))) c.res = c.json({ error: 'so_not_found', docNo: c.req.param('docNo') }, 404);
    else await next();
  });
};

/** A picker's `lines`, each naming its sales order (docNo) or its delivery order (deliveryOrderId). */
export const pickerScope = (area: string): MiddlewareHandler<E> => async (c: Context<E>, next: Next) => {
  const open = scmAreaAllows(c.get('user'), area);
  await next();
  if (open || !c.res.ok) return;
  const body = (await c.res.json()) as { lines?: Line[] };
  const lines = body.lines ?? [];
  const orderOf = new Map<string, string>();
  const dos = [...new Set(lines.flatMap((l) => (!l.docNo && l.deliveryOrderId ? [l.deliveryOrderId] : [])))];
  if (dos.length) {
    /* company-scope: these ids come from the picker itself, which reads one company. */
    const { data } = await chunkIn<{ id: string; so_doc_no: string | null }>(dos, (batch, from, to) =>
      c.get('supabase').from('delivery_orders').select('id, so_doc_no').in('id', batch).order('id').range(from, to));
    for (const d of data) if (d.so_doc_no) orderOf.set(d.id, d.so_doc_no);
  }
  const no = (l: Line) => l.docNo ?? orderOf.get(l.deliveryOrderId ?? '');
  const seen = await visibleSalesOrders(c, lines.flatMap((l) => no(l) ?? []));
  c.res = c.json({ ...body, lines: lines.filter((l) => seen.has(no(l) ?? '')) });
};
