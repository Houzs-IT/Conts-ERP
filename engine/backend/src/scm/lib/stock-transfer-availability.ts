export type TransferShortage = {
  itemCode: string;
  productName: string | null;
  variantKey: string;
  requested: number;
  available: number;
};

export type TransferLineLike = {
  item_code: string;
  product_name?: string | null;
  variant_key?: string | null;
  qty: number;
};

const bucketKey = (itemCode: string, variantKey: string | null | undefined) => `${itemCode}::${variantKey ?? ''}`;

export function requestedByBucket(lines: TransferLineLike[]): Map<string, { itemCode: string; productName: string | null; variantKey: string; qty: number }> {
  const out = new Map<string, { itemCode: string; productName: string | null; variantKey: string; qty: number }>();
  for (const l of lines) {
    const k = bucketKey(l.item_code, l.variant_key);
    const cur = out.get(k);
    if (cur) cur.qty += Number(l.qty);
    else out.set(k, { itemCode: l.item_code, productName: l.product_name ?? null, variantKey: l.variant_key ?? '', qty: Number(l.qty) });
  }
  return out;
}

export function findTransferShortages(
  lines: TransferLineLike[],
  openByBucket: Map<string, number>,
  creditByBucket: Map<string, number> = new Map(),
): TransferShortage[] {
  const shortages: TransferShortage[] = [];
  for (const [k, want] of requestedByBucket(lines)) {
    const available = (openByBucket.get(k) ?? 0) + (creditByBucket.get(k) ?? 0);
    if (want.qty > available) {
      shortages.push({ itemCode: want.itemCode, productName: want.productName, variantKey: want.variantKey, requested: want.qty, available });
    }
  }
  return shortages;
}

export function shortageSentence(s: TransferShortage, warehouseLabel: string): string {
  const what = s.variantKey ? `${s.itemCode} (${s.variantKey})` : s.itemCode;
  const have = s.available <= 0 ? `No ${what} is left` : `Only ${s.available} of ${what}`;
  return `${have} in ${warehouseLabel}; this transfer asks for ${s.requested}.`;
}

export function insufficientStockBody(shortages: TransferShortage[], warehouseLabel: string) {
  const sentences = shortages.map((s) => shortageSentence(s, warehouseLabel));
  if (sentences.length === 1) {
    return { error: 'insufficient_stock', message: sentences[0]!, shortages };
  }
  return {
    error: 'insufficient_stock',
    message: `${shortages.length} lines ask for more than ${warehouseLabel} holds.`,
    problems: shortages.map((s, i) => ({ code: 'insufficient_stock', message: sentences[i]!, line: s.itemCode })),
    shortages,
  };
}

export function shortageFromPgError(err: { code?: unknown; details?: unknown } | null | undefined): TransferShortage | null {
  if (!err || String(err.code ?? '') !== 'P0414') return null;
  try {
    const d = JSON.parse(String(err.details ?? '')) as { item_code?: unknown; variant_key?: unknown; available?: unknown; requested?: unknown };
    return {
      itemCode: String(d.item_code ?? ''),
      productName: null,
      variantKey: String(d.variant_key ?? ''),
      requested: Number(d.requested ?? 0),
      available: Number(d.available ?? 0),
    };
  } catch {
    return null;
  }
}

export { bucketKey as transferBucketKey };
