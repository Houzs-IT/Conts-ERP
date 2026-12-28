import { buildVariantSummary } from '@2990s/shared';
import { fmtDateOrDash } from '../../shared/format';
import type { OutstandingGrnItem } from './suppliers-queries';

export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

export function outstandingGrnSearchText(it: OutstandingGrnItem): string {
  return [
    it.grnDocNo,
    it.supplierName,
    it.supplierCode,
    it.poDocNo ?? '',
    fmtDateOrDash(it.receivedAt),
    it.itemCode,
    it.description ?? '',
    buildVariantSummary(it.itemGroup, it.variants as Record<string, unknown> | null),
  ].join('\n').toLowerCase();
}

export function filterOutstandingGrnLines<T extends OutstandingGrnItem>(items: T[], query: string): T[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return items;
  return items.filter((it) => {
    const text = outstandingGrnSearchText(it);
    return terms.every((t) => text.includes(t));
  });
}
