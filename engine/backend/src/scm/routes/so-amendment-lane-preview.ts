import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { hasHouzsPerm, isSalesCaller } from '../lib/houzs-perms';
import { activeCompanyId } from '../lib/companyScope';
import { soAmendableHeaderFields } from '../shared/so-field-policy';
import { resolveAmendmentLaneSplit, summarizeLaneSplit } from '../lib/amendment-lane-resolve';
import { dropNoopAmendmentLines, type NoopCheckLine } from '../lib/amendment-noop-lines';
import { LINE_BUILD_ERRORS } from '../lib/amendment-lines';
import { PRICE_LANE_COMPANY_CODES } from '../shared/amendment-lane';
import { mergeLanesForVo, soVoLocked, voAppliesOnRaise } from '../lib/renovation-vo-rule';

const AMENDABLE_HEADER_FIELDS: Record<string, string> = soAmendableHeaderFields();

export const soAmendmentLanePreview = new Hono<{ Bindings: Env; Variables: Variables }>();

soAmendmentLanePreview.use('*', supabaseAuth);

soAmendmentLanePreview.post('/:docNo/amendments/lane-preview', async (c) => {
  const sb = c.get('supabase');
  const docNo = c.req.param('docNo');

  const isLaneApprover =
    hasHouzsPerm(c, 'scm.amendment.approve_lines') || hasHouzsPerm(c, 'scm.amendment.approve_delivery');
  if (!hasHouzsPerm(c, 'scm.amendment.create') && !isSalesCaller(c) && !isLaneApprover) {
    return c.json({ error: 'amendment_create_forbidden' }, 403);
  }

  let body: {
    headerChanges?: Record<string, unknown> | null;
    lines?: Array<NoopCheckLine>;
  };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }

  /* Own keys only, same trust boundary as the submit route: an unknown key is
     refused, not classified — classifyHeaderKey throws on one. */
  const headerChanges: Record<string, string | null> = {};
  const raw = body.headerChanges;
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (!Object.prototype.hasOwnProperty.call(AMENDABLE_HEADER_FIELDS, k)) {
        return c.json({ error: 'header_field_not_amendable', reason: `These fields cannot be changed by a VO: ${k}.` }, 400);
      }
      if (v !== null && typeof v !== 'string') return c.json({ error: 'header_field_invalid' }, 400);
      headerChanges[k] = v;
    }
  }
  const rawLines = (Array.isArray(body.lines) ? body.lines : []).map((l) => ({
    salesOrderItemId: typeof l?.salesOrderItemId === 'string' ? l.salesOrderItemId : null,
    changeType: typeof l?.changeType === 'string' ? l.changeType : undefined,
    newItemCode: typeof l?.newItemCode === 'string' ? l.newItemCode : null,
    newVariants: l?.newVariants ?? null,
    newQty: typeof l?.newQty === 'number' ? l.newQty : null,
    newUnitPriceSen: typeof l?.newUnitPriceSen === 'number' ? l.newUnitPriceSen : null,
    newRemark: typeof l?.newRemark === 'string' ? l.newRemark : null,
    newDiscountSen: typeof l?.newDiscountSen === 'number' ? l.newDiscountSen : null,
  }));

  const noopSplit = await dropNoopAmendmentLines(sb, docNo, rawLines);
  if (!noopSplit) return c.json(LINE_BUILD_ERRORS.unreadable, 500);
  // Price-lane carve-out is 2990's alone (owner 2026-09-21). Read the ACTIVE
  // company code, not the id — ids drift between environments.
  const priceLaneEnabled = PRICE_LANE_COMPANY_CODES.has(c.get('companyCode') ?? '');
  const split = await resolveAmendmentLaneSplit(sb, docNo, activeCompanyId(c), headerChanges, noopSplit.kept, priceLaneEnabled);
  if (!split) return c.json(LINE_BUILD_ERRORS.unreadable, 500);
  const { data: soRow } = await sb.from('mfg_sales_orders').select('status').eq('doc_no', docNo).maybeSingle();
  const contsVo = soVoLocked(soRow as { status?: string | null } | null);
  const shown = contsVo ? mergeLanesForVo(split) : split;
  return c.json({ ...summarizeLaneSplit(shown), droppedNoopLines: noopSplit.dropped.length, appliesNow: contsVo && voAppliesOnRaise() });
});
