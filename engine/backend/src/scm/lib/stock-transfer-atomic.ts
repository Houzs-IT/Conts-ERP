export type TransferLinePayload = {
  item_code: string;
  product_name: string | null;
  variant_key: string;
  qty: number;
  batch_no: string | null;
};

type RawLine = {
  item_code: string;
  product_name: string | null;
  variant_key: string | null;
  qty: number;
};

export function buildTransferPayload(
  lines: RawLine[],
  batchByBucket: Map<string, string | null>,
): TransferLinePayload[] {
  const out: TransferLinePayload[] = [];
  for (const ln of lines) {
    const qty = Math.floor(Number(ln.qty ?? 0));
    if (qty <= 0) continue;
    const variantKey = ln.variant_key ?? '';
    const batchNo = batchByBucket.get(`${ln.item_code}::${variantKey}`) ?? null;
    out.push({
      item_code: ln.item_code,
      product_name: ln.product_name ?? null,
      variant_key: variantKey,
      qty,
      batch_no: batchNo,
    });
  }
  return out;
}
