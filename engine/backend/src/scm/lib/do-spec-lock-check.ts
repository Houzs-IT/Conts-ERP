// Does this line edit change the product or spec of a line on a shipped delivery order? Compares the stock bucket the
// line shipped under with the one the request would put it in, so a request that only re-sends the same spec passes.
import { computeVariantKey, type VariantAttrs } from '../shared';
import { DO_SPEC_LOCKED_MESSAGE, doSpecLocked } from '../shared/do-spec-lock';

type PrevLine = { item_code?: unknown; item_group?: unknown; variants?: unknown };

export function shippedDoSpecRefusal(
  status: string | null, prev: PrevLine, body: Record<string, unknown>,
): { error: string; message: string } | null {
  if (!doSpecLocked(status)) return null;
  const codeChanged = body.itemCode !== undefined
    && String(body.itemCode ?? '').trim() !== String(prev.item_code ?? '').trim();
  /* The stored group on both sides: the group is the SKU's, so it cannot change while the code does not. */
  const group = (prev.item_group as string | null | undefined) ?? null;
  const shipped = computeVariantKey(group, (prev.variants ?? null) as VariantAttrs | null);
  const next = computeVariantKey(group, (body.variants !== undefined ? body.variants : prev.variants ?? null) as VariantAttrs | null);
  if (!codeChanged && next === shipped) return null;
  return { error: 'spec_locked_after_ship', message: DO_SPEC_LOCKED_MESSAGE };
}
