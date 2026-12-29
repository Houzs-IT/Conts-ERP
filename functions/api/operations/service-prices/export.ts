import { type Env, all, fail, mytToday } from '../../../_lib/db';
import { requireSession, isFieldRole } from '../../../_lib/auth';
import { csvCell } from '../../../_lib/csv';
import { isPayHidden } from '../../../_lib/cleaningPowers';
import { hasServicePrices, loadPrices, sheetRows, priceGrids, SHEET_COLUMNS, DOMAINS, withoutCost } from '../../../_lib/servicePrices';

/** GET /api/operations/service-prices/export?domain= — the item list with today's prices as a CSV for Excel: one row per
 *  item, or per item and layout for an item priced by layout. The same columns come back in through import. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Only the office sees service prices.', 403);
  if (!(await hasServicePrices(env))) return fail('NOT_CONFIGURED', 'Service prices need a system update from IT.', 501);
  const domain = new URL(request.url).searchParams.get('domain');
  const scoped = !!domain && (DOMAINS as readonly string[]).includes(domain);
  const items = await all<any>(env, `SELECT * FROM service_items ${scoped ? 'WHERE domain = ?' : ''} ORDER BY domain, code`, ...(scoped ? [domain] : []));
  const today = mytToday();
  const prices = withoutCost(await loadPrices(env), items, domain => isPayHidden(session, domain));
  const lines = [SHEET_COLUMNS.map(csvCell).join(','), ...sheetRows(items, prices, today, await priceGrids(env)).map(r => r.map(csvCell).join(','))];
  // A BOM so Excel reads the file as UTF-8.
  return new Response('﻿' + lines.join('\r\n') + '\r\n', { headers: {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="service-prices-${scoped ? `${domain}-` : ''}${today}.csv"`,
  } });
};
