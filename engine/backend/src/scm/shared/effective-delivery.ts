export function effectiveDelivery(
  ...dates: Array<string | null | undefined>
): string | null {
  let best: string | null = null;
  for (const d of dates) {
    if (!d) continue;
    if (best === null || d > best) best = d;
  }
  return best;
}

export type SoDeliveryDateRow = {
  customer_delivery_date?: string | Date | null;
  customerDeliveryDate?: string | Date | null;
  amended_delivery_date?: string | Date | null;
  amendedDeliveryDate?: string | Date | null;
  line_delivery_date?: string | Date | null;
  lineDeliveryDate?: string | Date | null;
  line_delivery_date_overridden?: boolean | null;
  lineDeliveryDateOverridden?: boolean | null;
};

function dayOf(v: string | Date | null | undefined): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  return s === '' ? null : s.slice(0, 10);
}

export function effectiveSoDelivery(row: SoDeliveryDateRow): string | null {
  const lineDate = dayOf(row.line_delivery_date ?? row.lineDeliveryDate);
  const overridden = row.line_delivery_date_overridden ?? row.lineDeliveryDateOverridden ?? false;
  if (overridden === true && lineDate !== null) return lineDate;
  return dayOf(row.amended_delivery_date ?? row.amendedDeliveryDate)
      ?? dayOf(row.customer_delivery_date ?? row.customerDeliveryDate)
      ?? lineDate;
}
