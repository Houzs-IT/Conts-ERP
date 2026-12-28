import type { OrderDepositForInvoice } from './si-order-deposit';

export type SiReceipt = { paid_at: string | null; method: string | null; amount_sen: number };
export type SiReceipts = { order: SiReceipt[]; invoice: SiReceipt[] };

type OwnRow = { paid_at?: string | null; method?: string | null; amount_sen?: number | string | null };

const byDay = (a: SiReceipt, b: SiReceipt): number => String(a.paid_at ?? '').localeCompare(String(b.paid_at ?? ''));

export function invoiceReceipts(deposit: OrderDepositForInvoice | null, own: readonly OwnRow[]): SiReceipts {
  return {
    order: (deposit?.autocount_sen === 0 ? deposit.transactions : [])
      .map((t) => ({ paid_at: t.paid_at, method: t.method, amount_sen: Number(t.amount_sen) }))
      .sort(byDay),
    invoice: own
      .map((p) => ({ paid_at: p.paid_at ?? null, method: p.method ?? null, amount_sen: Number(p.amount_sen ?? 0) }))
      .sort(byDay),
  };
}
