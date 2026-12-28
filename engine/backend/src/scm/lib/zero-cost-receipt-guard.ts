import type { Context } from 'hono';
import { refuseWithoutWriting } from './no-write-refusal';
import { isServiceLine } from '../shared/service-sku';
import { pgrestIn } from './pgrest-in-list';

export type ReceiptCostLine = {
  id?: string | null;
  itemCode: string;
  qtyAccepted: number;
  unitCostSen: number;
  itemGroup?: string | null;
  zeroCostAck?: boolean | null;
};

export type UncostedReceiptLine = {
  id: string | null;
  itemCode: string;
  qtyAccepted: number;
  knownUnitCostSen: number;
};

export const ZERO_COST_RECEIPT_ERROR = 'zero_cost_receipt';

/* ── The owner's ruling, 2026-09-10: a receipt SAVES without a price ────────
   His words, twice: 「GRN 没有amount 也要可以save」 and 「然后我要GRN 没有amount
   也可以save」, after a New Goods Receipt refused three bedframe lines.

   It is his standing philosophy applied to this screen — 「尽量放宽,不要有硬墙」 —
   and the refusal above WAS a hard wall: the receipt could not be saved at all
   until somebody either typed a price they did not have or ticked a box per
   line.

   WHAT IS GIVEN UP, said plainly, because the header of this file is the case
   AGAINST it and every word of that case is still true: a zero that reaches a
   lot is consumed at RM0 COGS, the margin then reads 100%, and once the unit
   ships the COGS is settled and must never be rewritten. This company has
   already paid that bill once — the 2026-09-02 clean-up moved 5,030 units off
   zero cost and put RM 1,038,168 back into the inventory value.

   WHAT IS KEPT, and it is the half that actually mattered. The old comment says
   the danger is that a zero is INVISIBLE — "nothing downstream distinguishes
   'free' from 'we forgot the price'". That is no longer true of these lines. A
   receipt saved without a price is STAMPED as one, with nobody's name on it:

     zero_cost_ack     = true   -> the post path proceeds
     zero_cost_ack_by  = NULL   -> NOBODY said this was free
     zero_cost_reason  = the sentence below

   So `zero_cost_ack = true AND zero_cost_ack_by IS NULL` is exactly the
   population "received with no price, unclaimed" — findable in one predicate,
   which is what `backfill-zero-cost-lots.mjs` needs to price them later. A
   line an operator really ticks still carries their id, and the two can never
   be confused. */
export const RECEIVED_WITH_NO_PRICE =
  'Received with no price on the supplier document (owner ruling 2026-09-10). '
  + 'Nobody has said this arrived free — price it when the supplier invoice comes in.';

export async function recordReceivedWithNoPrice(
  sb: any,
  lines: ReadonlyArray<{ id: string | null }>,
  now: string = new Date().toISOString(),
): Promise<{ stamped: number; failed: number }> {
  const ids = lines.map((l) => l.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (ids.length === 0) return { stamped: 0, failed: 0 };
  try {
    const { error } = await sb.from('grn_items')
      .update({
        zero_cost_ack: true,
        zero_cost_ack_by: null,
        zero_cost_ack_at: now,
        zero_cost_reason: RECEIVED_WITH_NO_PRICE,
      })
      .in('id', ids);
    return error ? { stamped: 0, failed: ids.length } : { stamped: ids.length, failed: 0 };
  } catch {
    return { stamped: 0, failed: ids.length };
  }
}

export function normalizeMaterialCode(code: string | null | undefined): string {
  return (code ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export function zeroCostAckColumns(
  body: { zeroCostAck?: unknown; zeroCostReason?: unknown },
  userId: string | null,
  now: string = new Date().toISOString(),
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const reasonGiven = body.zeroCostReason !== undefined;
  const reason = reasonGiven ? (String(body.zeroCostReason ?? '').trim() || null) : undefined;
  if (body.zeroCostAck === undefined) {
    if (reasonGiven) out.zero_cost_reason = reason;
    return out;
  }
  const ack = body.zeroCostAck === true || body.zeroCostAck === 'true' || body.zeroCostAck === 1;
  out.zero_cost_ack = ack;
  out.zero_cost_ack_by = ack ? userId : null;
  out.zero_cost_ack_at = ack ? now : null;
  if (reasonGiven) out.zero_cost_reason = reason;
  else if (!ack) out.zero_cost_reason = null;
  return out;
}

export function findUncostedReceiptLines(
  lines: ReceiptCostLine[],
  knownCostSenByCode: Map<string, number>,
): UncostedReceiptLine[] {
  const out: UncostedReceiptLine[] = [];
  for (const line of lines) {
    if (isServiceLine({ itemGroup: line.itemGroup ?? null, itemCode: line.itemCode })) continue;
    if (!(Number(line.qtyAccepted) > 0)) continue;
    if (Number(line.unitCostSen) > 0) continue;
    if (line.zeroCostAck === true) continue;
    const known = knownCostSenByCode.get(normalizeMaterialCode(line.itemCode)) ?? 0;
    if (!(known > 0)) continue;
    out.push({
      id: line.id ?? null,
      itemCode: line.itemCode,
      qtyAccepted: Number(line.qtyAccepted),
      knownUnitCostSen: known,
    });
  }
  return out;
}

export function zeroCostReceiptResponse(lines: UncostedReceiptLine[]) {
  return {
    error: ZERO_COST_RECEIPT_ERROR,
    message:
      'These lines would receive stock at zero cost, but the item has been purchased at a real price before. ' +
      'Enter the unit price from the supplier goods-received document, or tick "Received free" on the line.',
    remedy: [
      'Open the receipt, edit the line, and enter the unit price shown on the supplier goods-received document; or',
      'if the line really did arrive free (GWP, demo, display), tick "Received free" on that line and say why, then confirm again.',
    ],
    ackField: 'zeroCostAck',
    lines,
  };
}

/* ── Answering the refusal, so the operator can actually act on it ──────────
   The remedy above is "enter the unit price, then confirm again", and for a
   caller sending an Idempotency-Key that was IMPOSSIBLE until 2026-08-17.
   lib/no-write-refusal.ts carries the full trace and the contract; this wrapper
   exists so the zero-cost exits cannot state the release WITHOUT stating their
   proof.

   `nothingWritten` is a REQUIRED argument rather than a default because the
   four exits do not agree: the three single-document routes delete their
   grn_items and grns rows before answering, while the batch receive raises one
   GRN per supplier bucket and an earlier bucket can have committed its
   document, its stock IN and its AutoCount conversion before a later one is
   refused. Releasing the key there would let the corrected resubmit receive
   those goods a SECOND time. */
export function refuseZeroCostReceipt(
  c: Context,
  body: ReturnType<typeof zeroCostReceiptResponse> | Record<string, unknown>,
  proof: { nothingWritten: boolean },
): Response {
  if (proof.nothingWritten) return refuseWithoutWriting(c, body, 409);
  return c.json(body, 409);
}

export async function loadKnownPurchaseCostSen(
  sb: any,
  itemCodes: string[],
  companyId: number | null,
): Promise<Map<string, number>> {
  const codes = [...new Set(itemCodes.map((c) => (c ?? '').trim()).filter(Boolean))];
  const known = new Map<string, number>();
  if (codes.length === 0) return known;
  try {
    let q = pgrestIn(sb.from('inventory_lots')
      .select('item_code, unit_cost_sen, received_at'), 'item_code', codes)
      .gt('unit_cost_sen', 0)
      .order('received_at', { ascending: false })
      .limit(2000);
    if (companyId != null) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error) {
      // eslint-disable-next-line no-console
      console.error('[zero-cost-receipt-guard] inventory_lots priced-receipt read failed:', (error as { message?: unknown }).message ?? error);
    }
    for (const r of (data ?? []) as Array<{ item_code: string; unit_cost_sen: number | null }>) {
      const k = normalizeMaterialCode(r.item_code);
      if (!known.has(k) && Number(r.unit_cost_sen) > 0) known.set(k, Number(r.unit_cost_sen));
    }
  } catch {
    return new Map();
  }
  return known;
}

export async function checkReceiptCosts(
  sb: any,
  lines: ReceiptCostLine[],
  companyId: number | null,
): Promise<ReturnType<typeof zeroCostReceiptResponse> | null> {
  const candidates = lines.filter(
    (l) => Number(l.qtyAccepted) > 0
      && !(Number(l.unitCostSen) > 0)
      && l.zeroCostAck !== true
      && !isServiceLine({ itemGroup: l.itemGroup ?? null, itemCode: l.itemCode }),
  );
  if (candidates.length === 0) return null;
  const known = await loadKnownPurchaseCostSen(sb, candidates.map((l) => l.itemCode), companyId);
  const offenders = findUncostedReceiptLines(candidates, known);
  if (offenders.length === 0) return null;
  await recordReceivedWithNoPrice(sb, offenders);
  return null;
}
