import { isPayHidden, maySetServicePrices } from '../../../../_lib/cleaningPowers';
import { type Env, one, json, fail, audit } from '../../../../_lib/db';
import { requireSession } from '../../../../_lib/auth';
import { hasServicePrices, checkPriceRows, writePrices, priceGrids, gridOf, keepStoredCost, loadPrices, wouldDropPay, BED_PAY_FIRST } from '../../../../_lib/servicePrices';

/** POST /api/operations/service-prices/:id/prices { effectiveFrom, note?, rows: [{ layout, ownerPrice, internalCost }] }
 *  A price change from a date (the same date again replaces it). Jobs on earlier days keep the prices they had; a job
 *  already finished keeps the amounts it was charged at. Needs Set cleaning prices, or Full on Maintenance. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!maySetServicePrices(session)) return fail('FORBIDDEN', 'Setting prices is not in your access.', 403);
  if (!(await hasServicePrices(env))) return fail('NOT_CONFIGURED', 'Service prices need a system update from IT.', 501);
  const item = await one<{ id: string; code: string; domain: string; by_layout: number; by_bed?: number }>(env, 'SELECT * FROM service_items WHERE id = ?', String(params.id));
  if (!item) return fail('NOT_FOUND', 'That item no longer exists.', 404);
  const grids = await priceGrids(env);
  let set = checkPriceRows(await request.json<any>().catch(() => null), !!item.by_layout, gridOf(item, grids));
  if ('error' in set) return set.error;
  if (isPayHidden(session, item.domain)) {
    set = keepStoredCost(set);
    if (item.by_bed && wouldDropPay(item, (await loadPrices(env)).get(item.id) ?? [], set, grids.bedPricing)) return fail('FORBIDDEN', BED_PAY_FIRST, 403);
  }
  await writePrices(env, item.id, set, session.userId);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'service_item.prices', entityTable: 'service_items', entityId: item.id, after: { code: item.code, ...set } });
  return json({ ok: true, effectiveFrom: set.effectiveFrom, saved: set.rows.length });
};
