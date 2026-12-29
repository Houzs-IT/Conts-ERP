/* Owner, 29 Dec 2026: a person sees only their own records, and may not change what they may not see. Mounted in
   scm/index.ts after the area guard and before the router, while c.get('user') is still the signed-in person. */
import type { MiddlewareHandler } from 'hono';
import { hasPositionCapability } from '../../services/positionCapabilities';
import type { Env, Variables } from '../env';
import { canViewAllSales, hasHouzsPerm, isSalesCaller } from '../lib/houzs-perms';
import { chunkIn } from '../lib/paginate-all';
import { salesRecordHidden, visibleSalesOrders } from '../lib/sales-doc-scope';
import { scmAreaAllows } from './area-guard';
import { supabaseAuth } from './auth';

type E = { Bindings: Env; Variables: Variables };

/* Every spelling the database takes for an id. Anything else under the prefix (from-sos, export) names no record. */
const RECORD_ID = /^\{?[0-9a-f]{4}(-?[0-9a-f]{4}){7}\}?$/i;

/* Transport and the warehouse run deliveries they did not sell (the planning board shows every delivery order). */
const DELIVERY_AREAS = ['scm.transportation.drivers', 'scm.warehouse.inventory'];

/** A change to a delivery order, sales invoice or delivery return named by its id: the record the caller may not see
 *  answers as one that does not exist. */
export const ownRecordWrites = (type: 'delivery_order' | 'sales_invoice' | 'delivery_return'): MiddlewareHandler<E> => async (c, next) => {
  const id = c.req.param('id') ?? '';
  if (c.req.method === 'GET' || c.req.method === 'HEAD' || !RECORD_ID.test(id)) return next();
  const user = c.get('user');
  const runsDeliveries = type === 'delivery_order' && DELIVERY_AREAS.some((a) => scmAreaAllows(user, a));
  await supabaseAuth(c, async () => {
    if (type === 'delivery_order') {
      const who = c.get('houzsUser');
      /* A capability bypass is the scan / arrival / revert step, whose handler checks the verb itself. */
      if (c.get('scmWriteBypassed') || (runsDeliveries && !isSalesCaller(c))
        || hasPositionCapability(who, 'scm.do.dispatch') || hasPositionCapability(who, 'scm.do.revert')) return next();
    }
    if (await salesRecordHidden(c, type, id)) c.res = c.json({ error: 'not_found' }, 404);
    else await next();
  });
};

/* Whoever raises something from an order line reads any line, as on the other "create from" pickers
   (middleware/convert-source-scope.ts). */
const LINE_USERS = ['scm.procurement.po', 'scm.procurement.production', 'scm.procurement.grn', 'scm.sales.delivery', 'scm.sales.invoices', ...DELIVERY_AREAS];

/** The line-status picker: `lines` keyed by sales order line id. */
export const lineStatusScope: MiddlewareHandler<E> = async (c, next) => {
  const user = c.get('user');
  const raises = LINE_USERS.some((a) => scmAreaAllows(user, a));
  await supabaseAuth(c, async () => {
    await next();
    if (!c.res.ok || canViewAllSales(c) || hasHouzsPerm(c, 'scm.renovation.po_split') || raises) return;
    const body = (await c.res.json()) as { lines?: Record<string, unknown> };
    const lines = body.lines ?? {};
    /* company-scope: only narrows what the route, which reads one company, has already answered. */
    const { data } = await chunkIn<{ id: string; doc_no: string }>(Object.keys(lines), (batch, from, to) =>
      c.get('supabase').from('mfg_sales_order_items').select('id, doc_no').in('id', batch).order('id').range(from, to));
    const seen = await visibleSalesOrders(c, data.map((r) => r.doc_no));
    const mine = new Set(data.filter((r) => seen.has(r.doc_no)).map((r) => r.id));
    c.res = c.json({ ...body, lines: Object.fromEntries(Object.entries(lines).filter(([id]) => mine.has(id))) });
  });
};
