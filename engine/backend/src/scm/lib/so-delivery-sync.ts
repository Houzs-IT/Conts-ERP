import { DO_NOT_DELIVERED_IN_LIST, doCountsAsDelivered } from '../shared/do-shipped-states';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isServiceLine } from '../shared';
import { recordSoAudit } from './so-audit';
import { advanceSoGeneration } from './so-generation';
import { loadUnlinkedDoCoverage } from './do-unlinked-coverage';
import { autoFinalInvoiceBestEffort } from './auto-final-invoice';

export type SoLineQty = { id: string; qty: number };
export type DoLineQty = { soItemId: string | null; qty: number };

export type DoLineCensus = {
  doNumber: string;
  status: string | null;
  lineCount: number | null;
  rowCount: number;
};

export function emptyLiveDeliveries(dos: DoLineCensus[]): string[] {
  return dos
    .filter((d) => doCountsAsDelivered(d.status) && d.rowCount === 0)
    .map((d) => d.doNumber);
}

async function loadEmptyLiveDeliveries(sb: SupabaseClient, docNo: string): Promise<string[]> {
  try {
    const { data: dosRaw, error } = await sb
      .from('delivery_orders')
      .select('id, do_number, status, line_count')
      .eq('so_doc_no', docNo);
    if (error || !dosRaw || dosRaw.length === 0) return [];
    const dos = dosRaw as Array<{ id: string; do_number: string; status: string | null; line_count: number | null }>;
    const { data: rowsRaw, error: rowsErr } = await sb
      .from('delivery_order_items')
      .select('delivery_order_id')
      .in('delivery_order_id', dos.map((d) => d.id));
    if (rowsErr) return [];
    const rowsByDo = new Map<string, number>();
    for (const r of (rowsRaw ?? []) as Array<{ delivery_order_id: string | null }>) {
      if (!r.delivery_order_id) continue;
      rowsByDo.set(r.delivery_order_id, (rowsByDo.get(r.delivery_order_id) ?? 0) + 1);
    }
    return emptyLiveDeliveries(dos.map((d) => ({
      doNumber: d.do_number,
      status: d.status,
      lineCount: d.line_count,
      rowCount: rowsByDo.get(d.id) ?? 0,
    })));
  } catch {
    return [];
  }
}

const RELEASE_REFUSED_ACTION = 'RELEASE_REFUSED';
const RELEASE_REFUSED_QUIET_MS = 24 * 60 * 60 * 1000;

async function recordReleaseRefused(
  sb: SupabaseClient,
  docNo: string,
  actorId: string | null | undefined,
  brokenDos: string[],
): Promise<void> {
  try {
    const note = `Kept at DELIVERED: ${brokenDos.join(', ')} count(s) as delivered but hold NO line rows. `
      + 'That is broken delivery evidence, not an un-delivery. The order is NOT released to re-ship; '
      + 'restore the delivery order lines (see docs/bugs, 2026-09-04) and the next sync clears this.';
    /* eslint-disable-next-line no-console */
    console.warn(`[so-delivery-sync] ${docNo}: ${note}`);
    const since = new Date(Date.now() - RELEASE_REFUSED_QUIET_MS).toISOString();
    const { data: recent, error: recentErr } = await sb
      .from('mfg_so_audit_log')
      .select('id')
      .eq('so_doc_no', docNo)
      .eq('action', RELEASE_REFUSED_ACTION)
      .gte('created_at', since)
      .limit(1);
    if (recentErr) return;
    if ((recent ?? []).length > 0) return;
    await recordSoAudit(sb, {
      docNo,
      action: RELEASE_REFUSED_ACTION,
      actorId: actorId ?? null,
      actorName: 'System (delivery sync)',
      source: 'automation',
      statusSnapshot: 'DELIVERED',
      fieldChanges: [{ field: 'status', from: 'DELIVERED', to: 'DELIVERED' }],
      note,
    });
  } catch {
    /* best-effort — the hold itself already happened; the note is a courtesy */
  }
}

export function isSoFullyCovered(
  soLines: SoLineQty[],
  doLines: DoLineQty[],
  returnLines: DoLineQty[] = [],
): boolean {
  if (soLines.length === 0) return false;
  const netByLine = new Map<string, number>();
  for (const d of doLines) {
    if (!d.soItemId) continue;
    netByLine.set(d.soItemId, (netByLine.get(d.soItemId) ?? 0) + (d.qty ?? 0));
  }
  for (const r of returnLines) {
    if (!r.soItemId) continue;
    netByLine.set(r.soItemId, (netByLine.get(r.soItemId) ?? 0) - (r.qty ?? 0));
  }
  return soLines.every((l) => (netByLine.get(l.id) ?? 0) >= l.qty);
}

const DELIVERABLE_FROM = ['CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED'];

const RELEASE_TO = 'READY_TO_SHIP';

export async function syncSoDeliveredFromDo(
  sb: SupabaseClient,
  soDocNos: Array<string | null | undefined>,
  actorId: string | null | undefined,
): Promise<void> {
  const docs = [...new Set(soDocNos.filter((d): d is string => !!d))];
  for (const docNo of docs) {
    try {
      const { data: so } = await sb
        .from('mfg_sales_orders').select('status, company_id').eq('doc_no', docNo).maybeSingle();
      const status = (so as { status?: string } | null)?.status;
      const soCompanyId = (so as { company_id?: number | null } | null)?.company_id ?? null;
      if (!status) continue;
      const canAdvance = DELIVERABLE_FROM.includes(status);
      const canRelease = status === 'DELIVERED';
      if (!canAdvance && !canRelease) continue;

      const { data: soItemsRaw } = await sb
        .from('mfg_sales_order_items').select('id, qty, item_code, item_group')
        .eq('doc_no', docNo).eq('cancelled', false);
      const soLines = ((soItemsRaw ?? []) as Array<{ id: string; qty: number; item_code: string | null; item_group: string | null }>)
        .map((l) => ({ id: l.id, qty: Number(l.qty), item_code: l.item_code, item_group: l.item_group }));
      if (soLines.length === 0) continue;

      const { data: doItemsRaw } = await sb
        .from('delivery_order_items')
        .select('id, so_item_id, qty, delivery_orders!inner(status)')
        .in('so_item_id', soLines.map((l) => l.id))
        .not('delivery_orders.status', 'in', DO_NOT_DELIVERED_IN_LIST);
      const doItemRows = (doItemsRaw ?? []) as Array<{ id: string; so_item_id: string | null; qty: number }>;
      const doLines = doItemRows.map((d) => ({ soItemId: d.so_item_id, qty: Number(d.qty) }));

      const linkedByLine = new Map<string, number>();
      for (const d of doLines) {
        if (!d.soItemId) continue;
        linkedByLine.set(d.soItemId, (linkedByLine.get(d.soItemId) ?? 0) + d.qty);
      }
      const attributed = await loadUnlinkedDoCoverage(
        sb,
        [docNo],
        soLines.map((l) => ({ id: l.id, docNo, itemCode: l.item_code, qty: l.qty })),
        linkedByLine,
      );
      for (const a of attributed) {
        doItemRows.push({ id: a.doLineId, so_item_id: a.soItemId, qty: a.qty });
        doLines.push({ soItemId: a.soItemId, qty: a.qty });
      }

      const doLineToSoItem = new Map<string, string | null>();
      for (const d of doItemRows) doLineToSoItem.set(d.id, d.so_item_id);
      const returnLines: DoLineQty[] = [];
      const doLineIds = doItemRows.map((d) => d.id);
      if (doLineIds.length > 0) {
        const { data: drItemsRaw } = await sb
          .from('delivery_return_items')
          .select('do_item_id, qty_returned, delivery_returns!inner(status)')
          .in('do_item_id', doLineIds)
          .neq('delivery_returns.status', 'CANCELLED');
        for (const r of (drItemsRaw ?? []) as Array<{ do_item_id: string | null; qty_returned: number }>) {
          if (!r.do_item_id) continue;
          const soItemId = doLineToSoItem.get(r.do_item_id) ?? null;
          returnLines.push({ soItemId, qty: Number(r.qty_returned ?? 0) });
        }
      }

      const fullyCovered = isSoFullyCovered(soLines, doLines, returnLines);

      const netByLine = new Map<string, number>();
      for (const d of doLines) {
        if (!d.soItemId) continue;
        netByLine.set(d.soItemId, (netByLine.get(d.soItemId) ?? 0) + (d.qty ?? 0));
      }
      for (const r of returnLines) {
        if (!r.soItemId) continue;
        netByLine.set(r.soItemId, (netByLine.get(r.soItemId) ?? 0) - (r.qty ?? 0));
      }
      const shippedLines = soLines.filter((l) =>
        !isServiceLine({ itemGroup: l.item_group, itemCode: l.item_code }) &&
        (netByLine.get(l.id) ?? 0) >= l.qty);
      const stampedCodes: string[] = [];
      for (const l of shippedLines) {
        const { data: stamped } = await sb.from('mfg_sales_order_items')
          .update({ stock_status: 'READY', stock_qty_ready: l.qty })
          .eq('id', l.id)
          .neq('stock_status', 'READY')
          .select('id');
        if ((stamped ?? []).length > 0) stampedCodes.push(l.item_code ?? l.id);
      }
      if (stampedCodes.length > 0) {
        await recordSoAudit(sb, {
          docNo,
          action: 'UPDATE_LINE',
          actorId: actorId ?? null,
          actorName: 'System (delivery sync)',
          source: 'automation',
          note: 'Line(s) marked READY — fully covered by delivery',
          fieldChanges: [{ field: 'stockStatus', from: 'auto', to: `READY: ${stampedCodes.join(', ')}` }],
        });
      }

      let target: string | null = null;
      if (fullyCovered && canAdvance) target = 'DELIVERED';
      else if (!fullyCovered && canRelease) {
        const broken = await loadEmptyLiveDeliveries(sb, docNo);
        if (broken.length > 0) {
          await recordReleaseRefused(sb, docNo, actorId, broken);
          continue;
        }
        target = RELEASE_TO;
      }
      if (!target || target === status) continue;

      const note = target === 'DELIVERED'
        ? 'Auto: Delivery Order fully covers this SO'
        : 'Auto: SO no longer fully delivered (DO cancelled / reduced, or goods returned) — released to re-ship';
      const generation = await advanceSoGeneration(sb, docNo, { status: target }, { status });
      if (!generation.applied) continue;
      await sb.from('mfg_so_status_changes').insert({
        ...(soCompanyId != null ? { company_id: soCompanyId } : {}),
        doc_no: docNo, from_status: status, to_status: target,
        changed_by: actorId ?? null, notes: note,
      });
      await recordSoAudit(sb, {
        docNo, action: 'UPDATE_STATUS', actorId: actorId ?? null,
        fieldChanges: [{ field: 'status', from: status, to: target }],
        statusSnapshot: target, source: 'automation',
        note,
      });
      if (target === 'DELIVERED') await autoFinalInvoiceBestEffort(sb, { docNo, companyId: soCompanyId, actorId: actorId ?? null });
    } catch {
      /* best-effort — a sync failure must NEVER roll back or block the DO */
    }
  }
}
