export const SO_LINK_TABLES = [
  'purchase_order_items',
  'delivery_order_items',
  'sales_invoice_items',
] as const;

export type SoLinkTable = (typeof SO_LINK_TABLES)[number];

export type SoLinkRow = { table: SoLinkTable; rowId: string; soItemId: string };

export type SoLineIdentity = {
  id: string;
  itemCode: string | null;
  lineNo?: number | null;
  variantSig?: string | null;
};

export type SoLineRelinkPlan = {
  restore: Array<{ table: SoLinkTable; rowId: string; soItemId: string }>;
  dropped: Array<{ table: SoLinkTable; rowId: string; oldSoItemId: string; itemCode: string | null }>;
};

const normCode = (code: string | null | undefined): string => (code ?? '').trim().toUpperCase();

export function soLineVariantSig(variants: unknown): string {
  const v = (variants ?? {}) as Record<string, unknown>;
  const raw = v.colourId ?? v.colourLabel ?? v.colourCode ?? '';
  return String(raw).trim().toUpperCase();
}

const bucketKey = (l: SoLineIdentity): string => `${normCode(l.itemCode)}\u0000${(l.variantSig ?? '').trim().toUpperCase()}`;

function orderedIds(lines: SoLineIdentity[]): Map<string, string[]> {
  const byCode = new Map<string, SoLineIdentity[]>();
  for (const l of lines) {
    if (!l.id) continue;
    const key = bucketKey(l);
    const bucket = byCode.get(key) ?? [];
    bucket.push(l);
    byCode.set(key, bucket);
  }
  const out = new Map<string, string[]>();
  for (const [code, bucket] of byCode) {
    const sorted = [...bucket].sort((a, b) => {
      const an = typeof a.lineNo === 'number' ? a.lineNo : Number.POSITIVE_INFINITY;
      const bn = typeof b.lineNo === 'number' ? b.lineNo : Number.POSITIVE_INFINITY;
      if (an !== bn) return an - bn;
      return a.id.localeCompare(b.id);
    });
    out.set(code, sorted.map((l) => l.id));
  }
  return out;
}

export function planSoLineRelink(
  oldLines: SoLineIdentity[],
  newLines: SoLineIdentity[],
  links: SoLinkRow[],
): SoLineRelinkPlan {
  const oldByCode = orderedIds(oldLines);
  const newByCode = orderedIds(newLines);

  const oldToNew = new Map<string, string>();
  const codeOfOld = new Map<string, string>();
  const humanCode = new Map<string, string>(oldLines.filter((l) => l.id).map((l) => [l.id, normCode(l.itemCode)]));
  for (const [code, oldIds] of oldByCode) {
    const newIds = newByCode.get(code) ?? [];
    oldIds.forEach((oldId, i) => {
      codeOfOld.set(oldId, humanCode.get(oldId) ?? code);
      const replacement = newIds[i];
      if (replacement) oldToNew.set(oldId, replacement);
    });
  }

  const plan: SoLineRelinkPlan = { restore: [], dropped: [] };
  for (const link of links) {
    if (!link.rowId || !link.soItemId) continue;
    const replacement = oldToNew.get(link.soItemId);
    if (replacement) {
      plan.restore.push({ table: link.table, rowId: link.rowId, soItemId: replacement });
    } else {
      plan.dropped.push({
        table: link.table,
        rowId: link.rowId,
        oldSoItemId: link.soItemId,
        itemCode: codeOfOld.get(link.soItemId) ?? null,
      });
    }
  }
  return plan;
}

export async function snapshotSoLineLinks(sb: any, soItemIds: string[]): Promise<SoLinkRow[]> {
  const ids = [...new Set(soItemIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const out: SoLinkRow[] = [];
  for (const table of SO_LINK_TABLES) {
    try {
      const { data, error } = await sb.from(table).select('id, so_item_id').in('so_item_id', ids);
      if (error) continue;
      for (const r of (data ?? []) as Array<{ id: string; so_item_id: string | null }>) {
        if (r.id && r.so_item_id) out.push({ table, rowId: r.id, soItemId: r.so_item_id });
      }
    } catch { /* table absent in this deployment — nothing to carry */ }
  }
  return out;
}

export async function applySoLineRelink(
  sb: any,
  plan: SoLineRelinkPlan,
  onWriteError: (error: { message?: string } | null | undefined, label: string) => void,
): Promise<{ restored: number; dropped: number }> {
  for (const r of plan.restore) {
    const { error } = await sb.from(r.table).update({ so_item_id: r.soItemId }).eq('id', r.rowId);
    onWriteError(error, `SO line re-link failed for ${r.table} ${r.rowId}`);
  }
  return { restored: plan.restore.length, dropped: plan.dropped.length };
}
