export interface AutoMatchCandidate {
  docNo: string;
  debtorName: string | null;
}

const nameKey = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

export function pickCrossCategoryMatch(
  candidatesNewestFirst: AutoMatchCandidate[],
  customerName: string,
  usedSourceDocNos: Iterable<string>,
): AutoMatchCandidate | null {
  const wantName = nameKey(customerName);
  if (!wantName) return null;
  const used = new Set(usedSourceDocNos);
  for (const cand of candidatesNewestFirst) {
    if (nameKey(cand.debtorName) !== wantName) continue;
    if (used.has(cand.docNo)) continue;
    return cand;
  }
  return null;
}
