/* Supplier bills booked more than once, grouped for Finance to review (the
   rows that predate the refusal in duplicate-supplier-bill.ts). Ported from
   Houzs. What pairs is the refusal's own rule: company, supplier, the same bill
   number however it was typed, and quotation with quotation or formal invoice
   with formal invoice, on whichever page each was entered; a bill brought from
   AutoCount pairs with both. A cancelled copy is not live and never forms or
   joins a group. */

import { billRefKey, sameBillNumber, samePaper, type BillTable, type OnQuotation } from './duplicate-supplier-bill';

export type BillRow = {
  table: BillTable;
  id: string;
  companyId: number;
  supplierId: string | null;
  /** The supplier's numbers it answers to (billNumbers). */
  numbers: readonly string[];
  quotation: OnQuotation;
  status: string;
};

export type BillGroup<R extends BillRow> = { supplierId: string; billKey: string; rows: R[] };

export function groupDuplicateBills<R extends BillRow>(rows: readonly R[]): BillGroup<R>[] {
  const bySupplier = new Map<string, BillGroup<R>[]>();
  /* Those brought from AutoCount first: a quotation and a formal invoice that never pair with each other both join one. */
  const brought = (r: R) => Number(r.quotation === null);
  for (const r of [...rows].sort((a, b) => brought(b) - brought(a))) {
    if (String(r.status).toUpperCase() === 'CANCELLED' || !r.supplierId || r.numbers.length === 0) continue;
    const k = `${r.companyId}|${r.supplierId}`;
    const groups = bySupplier.get(k) ?? [];
    bySupplier.set(k, groups);
    const same = (x: R) => samePaper(x.quotation, r.quotation) && x.numbers.some((n) => r.numbers.some((m) => sameBillNumber(n, m)));
    const g = groups.find((x) => x.rows.some(same));
    if (g) g.rows.push(r);
    else groups.push({ supplierId: r.supplierId, billKey: billRefKey(r.numbers[0]), rows: [r] });
  }
  return [...bySupplier.values()].flat().filter((g) => g.rows.length > 1);
}
