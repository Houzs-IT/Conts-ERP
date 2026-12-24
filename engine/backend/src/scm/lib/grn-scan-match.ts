export type OpenPoLine = {
  poItemId: string;
  poId: string;
  poNumber: string;
  supplierId: string | null;
  itemCode: string;
  materialName: string | null;
  supplierSku: string | null;
  remaining: number;
};

export type SupplierSkuBinding = {
  supplierSku: string | null;
  acItemCode: string | null;
  itemCode: string;
};

export type ScannedGrnLine = {
  itemCode: string | null;
  barcode: string | null;
  description: string | null;
  qty: number;
};

export type MatchedPick = { poItemId: string; qty: number };

export type UnmatchedScanLine = {
  line: ScannedGrnLine;
  reason: 'no_open_po_line' | 'ambiguous' | 'nothing_remaining';
  candidatePoItemIds: string[];
};

export type GrnMatchResult = {
  picks: MatchedPick[];
  matchedPoNumbers: string[];
  unmatched: UnmatchedScanLine[];
  poNumberMatched: boolean;
  matchedPoNumberValue: string | null;
};

export function normalizeCode(v: string | null | undefined): string {
  return (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function matchGrnScanToPoLines(
  scannedPoNo: string | null,
  scannedLines: ScannedGrnLine[],
  openLines: OpenPoLine[],
  bindings: SupplierSkuBinding[],
): GrnMatchResult {
  const skuToItemCodes = new Map<string, Set<string>>();
  const add = (key: string | null, itemCode: string): void => {
    const k = normalizeCode(key);
    if (!k) return;
    const set = skuToItemCodes.get(k) ?? new Set<string>();
    set.add(normalizeCode(itemCode));
    skuToItemCodes.set(k, set);
  };
  for (const b of bindings) {
    add(b.supplierSku, b.itemCode);
    add(b.acItemCode, b.itemCode);
  }

  const scannedPoNorm = normalizeCode(scannedPoNo);
  let matchedPoNumberValue: string | null = null;
  if (scannedPoNorm) {
    for (const l of openLines) {
      if (normalizeCode(l.poNumber) === scannedPoNorm) { matchedPoNumberValue = l.poNumber; break; }
    }
  }
  const poNumberMatched = matchedPoNumberValue !== null;
  const scope = poNumberMatched
    ? openLines.filter((l) => l.poNumber === matchedPoNumberValue)
    : openLines;

  const linesByItemCode = new Map<string, OpenPoLine[]>();
  const linesBySupplierSku = new Map<string, OpenPoLine[]>();
  const push = (m: Map<string, OpenPoLine[]>, key: string, line: OpenPoLine): void => {
    if (!key) return;
    const arr = m.get(key) ?? [];
    arr.push(line);
    m.set(key, arr);
  };
  for (const l of scope) {
    push(linesByItemCode, normalizeCode(l.itemCode), l);
    push(linesBySupplierSku, normalizeCode(l.supplierSku), l);
  }

  const pickQtyByPoItem = new Map<string, number>();
  const pickPoNumbers = new Map<string, string>();
  const remainingById = new Map<string, number>();
  for (const l of scope) remainingById.set(l.poItemId, l.remaining);
  const unmatched: UnmatchedScanLine[] = [];
  const matchedPoNumberSet = new Set<string>();

  for (const sl of scannedLines) {
    if (!(sl.qty > 0)) continue;

    const candidateItemCodes = new Set<string>();
    const directItem = normalizeCode(sl.itemCode);
    if (directItem) candidateItemCodes.add(directItem);
    for (const raw of [sl.itemCode, sl.barcode]) {
      const mapped = skuToItemCodes.get(normalizeCode(raw));
      if (mapped) for (const ic of mapped) candidateItemCodes.add(ic);
    }

    const hits = new Map<string, OpenPoLine>();
    for (const ic of candidateItemCodes) {
      for (const l of linesByItemCode.get(ic) ?? []) hits.set(l.poItemId, l);
    }
    for (const raw of [sl.itemCode, sl.barcode]) {
      for (const l of linesBySupplierSku.get(normalizeCode(raw)) ?? []) hits.set(l.poItemId, l);
    }

    const hitList = [...hits.values()];
    if (hitList.length === 0) {
      unmatched.push({ line: sl, reason: 'no_open_po_line', candidatePoItemIds: [] });
      continue;
    }
    if (hitList.length > 1) {
      unmatched.push({ line: sl, reason: 'ambiguous', candidatePoItemIds: hitList.map((l) => l.poItemId) });
      continue;
    }
    const hit = hitList[0];
    const already = pickQtyByPoItem.get(hit.poItemId) ?? 0;
    const remaining = remainingById.get(hit.poItemId) ?? 0;
    if (remaining <= 0) {
      unmatched.push({ line: sl, reason: 'nothing_remaining', candidatePoItemIds: [hit.poItemId] });
      continue;
    }
    // Clamp the running total for this PO line to its remaining qty (a delivery
    // order can never receive more than the PO still owes; the operator adjusts
    // on the draft if the physical delivery differs).
    const want = already + sl.qty;
    pickQtyByPoItem.set(hit.poItemId, Math.min(want, remaining));
    pickPoNumbers.set(hit.poItemId, hit.poNumber);
    matchedPoNumberSet.add(hit.poNumber);
  }

  const picks: MatchedPick[] = [...pickQtyByPoItem.entries()]
    .filter(([, qty]) => qty > 0)
    .map(([poItemId, qty]) => ({ poItemId, qty }));

  return {
    picks,
    matchedPoNumbers: [...matchedPoNumberSet],
    unmatched,
    poNumberMatched,
    matchedPoNumberValue,
  };
}
