import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import { reverseInventoryForDo, returnDoRacksOnCancel } from './delivery-orders-mfg';
import { syncSoDeliveredFromDo } from '../lib/so-delivery-sync';
import { doHasDownstream } from '../lib/downstream-lock';
import { recordEntityAudit, compactChanges, fieldChange } from '../lib/entity-audit';
import { hasPositionCapability } from '../../services/positionCapabilities';
import { requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';

const REVERTABLE_FROM = new Set(['LOADED', 'DISPATCHED']);
const RANK: Record<string, number> = { DRAFT: 0, LOADED: 1, DISPATCHED: 2 };

export const revertDeliveryOrderHandler = async (
  c: Context<{ Bindings: Env; Variables: Variables }>,
) => {
  const sb = c.get('supabase');
  const id = c.req.param('id');
  if (!id) return c.json({ error: 'not_found' }, 404);
  const caller = c.get('houzsUser');
  const performedBy = (c.get('user') as { id?: string } | undefined)?.id ?? String(caller?.id ?? 'system');

  // 1) CAPABILITY — the exception power itself. ALWAYS required, even for a
  //    caller admitted on real scm.sales.delivery edit: a dispatcher may move a
  //    status forward, but UN-moving it (and returning stock) is the Ops lead's.
  //    `*` passes inside hasPositionCapability, so an owner/super-admin is exempt.
  if (!hasPositionCapability(caller, 'scm.do.revert')) {
    return c.json(
      {
        error: 'capability_required',
        reason:
          'Reverting a delivery order is an exception action for your Operations lead. Ask them to revert it.',
      },
      403,
    );
  }

  let body: { toStatus?: string; reason?: string };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const toStatus = String(body.toStatus ?? '').trim().toUpperCase();
  const reason = String(body.reason ?? '').trim();
  if (toStatus !== 'LOADED' && toStatus !== 'DRAFT') {
    return c.json(
      { error: 'invalid_target', reason: 'A revert may only move a delivery order back to LOADED or DRAFT.' },
      400,
    );
  }
  if (!reason) {
    return c.json({ error: 'reason_required', reason: 'A reason is required to revert a delivery order.' }, 400);
  }

  // 3) SCOPED LOAD — a DO is a per-company document; never revert another
  //    company's order (mirrors the status handler's scoped read).
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: doRow, error: doErr } = await scopeToCompanyId(
    sb.from('delivery_orders').select('id, do_number, status, company_id, so_doc_no').eq('id', id),
    co.companyId,
  ).maybeSingle();
  if (doErr) return c.json({ error: 'load_failed', reason: doErr.message }, 500);
  if (!doRow) return c.json(NOT_THIS_COMPANY, 404);
  const row = doRow as { do_number?: string | null; status?: string | null; company_id?: number | null; so_doc_no?: string | null };
  const from = String(row.status ?? '').toUpperCase();
  const doNo = row.do_number ?? id;
  const companyId = row.company_id ?? co.companyId;

  if (!REVERTABLE_FROM.has(from)) {
    return c.json(
      { error: 'not_revertable', reason: `A ${from} delivery order cannot be reverted — only a LOADED or DISPATCHED one can.` },
      409,
    );
  }
  if ((RANK[toStatus] ?? 0) >= (RANK[from] ?? 0)) {
    return c.json({ error: 'not_backward', reason: `A revert only moves backward; ${from} cannot revert to ${toStatus}.` }, 409);
  }

  const childLock = await doHasDownstream(sb, id);
  if (childLock) return c.json(childLock, 409);

  const now = new Date().toISOString();
  const patch: Record<string, string | null> = { status: toStatus, updated_at: now };
  if (from === 'DISPATCHED') patch.dispatched_at = null;
  const { data: updated, error: updErr } = await scopeToCompanyId(
    sb.from('delivery_orders').update(patch).eq('id', id),
    co.companyId,
  )
    .eq('status', from)
    .select('id, status')
    .maybeSingle();
  if (updErr) return c.json({ error: 'update_failed', reason: updErr.message }, 500);
  if (!updated) {
    return c.json(
      { error: 'status_changed', reason: 'The delivery order changed status before the revert applied. Reload and try again.' },
      409,
    );
  }

  const warnings: string[] = [];
  const reversesStock = toStatus === 'DRAFT';
  if (reversesStock) {
    let reversed = false;
    try {
      const w = await reverseInventoryForDo(sb, id, performedBy);
      warnings.push(...w);
      reversed = w.length === 0;
    } catch (e) {
      warnings.push(`DO reversal threw: ${e instanceof Error ? e.message : 'unknown'}`);
    }
    /* D6: retire the ship-and-return cycle (migration 0360) so this DO reads as never shipped: shipping it again
       takes the stock out again and a later revert returns only that ship. Only after a clean reversal; the SQL
       refuses if stock is still out. */
    if (reversed) {
      const { error: retireErr } = await sb.rpc('fn_retire_do_stock_cycle', { p_do_id: id });
      if (retireErr) warnings.push(`Stock was returned, but shipping this delivery order again will not take it out again: ${retireErr.message}`);
    }
    try {
      await returnDoRacksOnCancel(sb, id, doNo, performedBy, companyId);
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[do-revert] rack return failed:', e);
    }
    try {
      await syncSoDeliveredFromDo(sb, [row.so_doc_no], performedBy);
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[do-revert] so-sync failed:', e);
    }
    try {
      const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
      await queueAllocationRecompute(sb, 'do-revert');
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[do-revert] so-allocation failed:', e);
    }
  }

  await recordEntityAudit(sb, {
    entityType: 'DELIVERY_ORDER',
    entityId: id,
    entityDocNo: doNo,
    action: 'REVERSE',
    actor: caller,
    companyId,
    statusSnapshot: toStatus,
    note: `Reverted ${from} → ${toStatus}${reversesStock ? ' (stock restored)' : ''}: ${reason}`,
    fieldChanges: compactChanges([fieldChange('status', from, toStatus)]),
  });

  return c.json({
    deliveryOrder: updated,
    from,
    to: toStatus,
    inventoryReversed: reversesStock,
    warnings: warnings.length ? warnings : undefined,
  });
};

export default revertDeliveryOrderHandler;
