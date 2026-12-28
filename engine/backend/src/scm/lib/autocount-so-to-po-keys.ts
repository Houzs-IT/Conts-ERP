/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client; `sb` is
   `any` throughout the SCM routes, no exported client type. */
type Sb = any;

import { readPoTransferFacts } from './autocount-read';
import { composeSoToPo } from '../../services/autocount-writeback';
import type { AcDetail } from '../../services/autocount-writeback';
import type { PoTransferShape } from '../shared/po-transfer-shape';

export function poBodyForShape(
  shape: PoTransferShape,
  body: Record<string, unknown>,
  details: readonly AcDetail[],
): Record<string, unknown> {
  if (shape.kind === 'transfer') {
    return composeSoToPo(body as never, shape.dtlKeys, details) as unknown as Record<string, unknown>;
  }
  if (shape.kind === 'wait') {
    return composeSoToPo(body as never, [], details) as unknown as Record<string, unknown>;
  }
  return body;
}


/**
 * Fill `body.DtlKeys` (and each Detail's DtlKey) for a so_to_po whose keys were
 * unknown at enqueue. Mutates `body` in place and returns whether it filled.
 *
 * ALL OF THEM OR NONE. A partial set would transfer some lines and leave the
 * rest out of a purchase order that looks complete — worse than the refusal the
 * service gives for an empty array, because nothing would report it.
 *
 * Best-effort: on any read failure the body is left untouched and the service's
 * own named refusal answers, which is a clear error rather than a mystery.
 */
export async function backfillSoToPoKeys(
  sb: Sb,
  op: string,
  body: Record<string, unknown>,
  writeback: { table?: string; key?: string } | null | undefined,
): Promise<boolean> {
  if (op !== 'so_to_po' || !Array.isArray(body.DtlKeys) || body.DtlKeys.length !== 0) return false;
  if (writeback?.table !== 'purchase_orders' || !writeback.key) return false;
  const poId = String(writeback.key);
  try {
    const facts = await readPoTransferFacts(sb, poId);
    const keys = facts
      .map((f: { sourceAcDtlKey: number | null }) => f.sourceAcDtlKey)
      .filter((k): k is number => typeof k === 'number' && k > 0);
    if (!keys.length || keys.length !== facts.length) return false;
    body.DtlKeys = keys;
    const det = body.Details;
    if (Array.isArray(det) && det.length === keys.length) {
      det.forEach((d, i) => { (d as Record<string, unknown>).DtlKey = keys[i]; });
    }
    return true;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('so_to_po: DtlKey backfill failed:', e instanceof Error ? e.message : String(e));
    return false;
  }
}
