// ----------------------------------------------------------------------------
// pos-kpi-split — the Products / Service / KPI money split behind the POS
// My-Orders tiles. PURE: no I/O, no client, no env.
//
// The rule (Loo 2026-06-20), for ONE scope's set of orders:
//
//   Service  = total − goods            (delivery + every SERVICE line)
//   KPI      = the item-KPI-flagged portion of goods
//   Products = goods − KPI              (the commission threshold base)
//
// so the three rows sum back to the headline total. Products is the threshold
// base precisely BECAUSE the KPI portion is carved out of it: a flagged item
// earns a fixed bonus INSTEAD of percentage commission (hr-commission.ts), so
// counting it in Products would pay for it twice.
//
// Extracted from routes/pos.ts rather than left inline for two reasons: the
// arithmetic is the part worth testing (the reducer is trivial, the clamps are
// not), and /hr/commission applies the same carve-out — one home means the
// dashboard and the commission run cannot answer differently.
// ----------------------------------------------------------------------------

import { unitKpiExcludedSen, type ItemKpiFlag, type KpiUnit } from '../shared/hr-commission';

export const kpiSenForDocs = (
  docNos: readonly string[],
  unitsByDoc: ReadonlyMap<string, KpiUnit[]>,
  flags: readonly ItemKpiFlag[],
): number =>
  docNos.reduce(
    (sum, doc) =>
      sum
      + (unitsByDoc.get(doc) ?? []).reduce(
        (u, unit) => u + unitKpiExcludedSen(unit, flags as ItemKpiFlag[]),
        0,
      ),
    0,
  );

export interface ScopeRevenueSen {
  totalSen: number;
  goodsSen: number;
  kpiSen: number;
}

export interface ScopeRevenueMyr {
  total: number;
  products: number;
  service: number;
  kpi: number;
}

const toMyr = (sen: number): number => Math.round(Number(sen) / 100);

export const splitScopeRevenue = (r: ScopeRevenueSen): ScopeRevenueMyr => {
  const total = Math.max(0, Number(r.totalSen) || 0);
  const goods = Math.max(0, Number(r.goodsSen) || 0);
  const kpi = Math.min(Math.max(0, Number(r.kpiSen) || 0), goods);
  return {
    total: toMyr(total),
    products: toMyr(Math.max(0, goods - kpi)),
    service: toMyr(Math.max(0, total - goods)),
    kpi: toMyr(kpi),
  };
};
