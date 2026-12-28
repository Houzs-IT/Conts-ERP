import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

export type MoneyPayment = {
  id: string; paidOn: string; method: string; provider: string | null; amountSen: number;
  booked: boolean; collectedBy: string | null; convertedFrom: string | null;
};
export type MoneyRefund = { id: string; pvNumber: string; status: string; voucherDate: string; totalSen: number };
export type MoneyConversion = { paymentId: string; toDocNo: string; amountSen: number; paidOn: string; convertedOn: string };
export type OrderMoney = {
  docNo: string;
  status: string | null;
  cancelled: boolean;
  customer: { name: string | null; phone: string | null; customerId: string | null; debtorCode: string | null };
  payments: MoneyPayment[];
  bookedSen: number;
  refunds: MoneyRefund[];
  refundedSen: number;
  conversions: MoneyConversion[];
  convertedSen: number;
  remainingSen: number;
  totalSen: number;
  keepFraction: number;
  keepSen: number;
  movableSen: number;
  open: boolean;
  reason: string | null;
};
export type ConvertSource = {
  docNo: string; customer: string | null; status: string | null; cancelledOn: string | null;
  remainingSen: number; bookedSen: number;
  movableSen: number; keepSen: number;
};

export const ORDER_MONEY_KEY = (docNo: string) => ['so-money', docNo] as const;

export const useOrderMoney = (docNo: string | null | undefined) => useQuery({
  queryKey: ORDER_MONEY_KEY(docNo ?? ''),
  queryFn: () => authedFetch<{ money: OrderMoney; others: ConvertSource[] }>(`/mfg-sales-orders/${encodeURIComponent(docNo ?? '')}/money`),
  enabled: Boolean(docNo),
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

export const useConvertSources = (docNo: string | null | undefined, also: string[] = []) => useQuery({
  queryKey: ['so-convert-sources', docNo ?? '', also.join(',')],
  queryFn: () => authedFetch<{ sources: ConvertSource[] }>(`/mfg-sales-orders/${encodeURIComponent(docNo ?? '')}/convert-sources${also.length ? `?also=${encodeURIComponent(also.join(','))}` : ''}`),
  enabled: Boolean(docNo),
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

export const useOrdersWithMoney = (phone?: string | null, enabled = true) => useQuery({
  queryKey: ['so-with-money', phone ?? ''],
  queryFn: () => authedFetch<{ orders: ConvertSource[]; totalRemainingSen: number }>(`/mfg-sales-orders/with-money${phone ? `?phone=${encodeURIComponent(phone)}` : ''}`),
  enabled,
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

export const useCancelledWithMoney = (phone?: string | null, enabled = true) => useQuery({
  queryKey: ['so-cancelled-with-money', phone ?? ''],
  queryFn: () => authedFetch<{ orders: ConvertSource[]; totalRemainingSen: number }>(`/mfg-sales-orders/cancelled-with-money${phone ? `?phone=${encodeURIComponent(phone)}` : ''}`),
  enabled,
  staleTime: 15_000,
  retry: retryUnlessClientError,
});

export const useRequestRefunds = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (asks: Array<{ docNo: string; amountSen: number; note?: string | null }>) => {
      const out: Array<{ docNo: string; pvNumber?: string; error?: string }> = [];
      for (const a of asks) {
        try {
          const r = await authedFetch<{ id: string; pvNumber: string }>(`/mfg-sales-orders/${encodeURIComponent(a.docNo)}/money/refund`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amountSen: a.amountSen, note: a.note ?? null }),
          });
          out.push({ docNo: a.docNo, pvNumber: r.pvNumber });
        } catch (e) {
          out.push({ docNo: a.docNo, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return out;
    },
    onSuccess: (out) => {
      for (const o of out) void qc.invalidateQueries({ queryKey: ORDER_MONEY_KEY(o.docNo) });
      void qc.invalidateQueries({ queryKey: ['pv-refund-source'] });
      void qc.invalidateQueries({ queryKey: ['so-cancelled-with-money'] });
      void qc.invalidateQueries({ queryKey: ['so-with-money'] });
    },
  });
};

export const readConvertSource = async (docNo: string): Promise<{ ok: true; source: ConvertSource } | { ok: false; reason: string }> => {
  const clean = docNo.trim();
  if (!clean) return { ok: false, reason: 'Type the order number.' };
  try {
    const r = await authedFetch<{ money: OrderMoney }>(`/mfg-sales-orders/${encodeURIComponent(clean)}/money`);
    const m = r.money;
    if (m.remainingSen <= 0) return { ok: false, reason: m.reason ?? `${m.docNo} has no money left on it.` };
    if (m.movableSen <= 0) return { ok: false, reason: `${m.docNo} keeps ${fmtRmPlain(m.keepSen)} (${Math.round(m.keepFraction * 100)}% of ${fmtRmPlain(m.totalSen)}) while it stands — nothing can move.` };
    return { ok: true, source: { docNo: m.docNo, customer: m.customer.name, status: m.status, cancelledOn: null, remainingSen: m.remainingSen, bookedSen: m.bookedSen, movableSen: m.movableSen, keepSen: m.keepSen } };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
};

export const useRequestRefund = (docNo: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { amountSen: number; note?: string | null }) =>
      authedFetch<{ id: string; pvNumber: string }>(`/mfg-sales-orders/${encodeURIComponent(docNo)}/money/refund`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ORDER_MONEY_KEY(docNo) });
      void qc.invalidateQueries({ queryKey: ['pv-refund-source'] });
      void qc.invalidateQueries({ queryKey: ['so-cancelled-with-money'] });
      void qc.invalidateQueries({ queryKey: ['so-with-money'] });
    },
  });
};

export function useAddedConvertSources(listed: ConvertSource[]) {
  const [added, setAdded] = useState<ConvertSource[]>([]);
  const [more, setMore] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sources = useMemo(() => [...listed, ...added.filter((a) => !listed.some((l) => l.docNo === a.docNo))], [listed, added]);
  const add = async (): Promise<ConvertSource | null> => {
    setBusy(true);
    const r = await readConvertSource(more);
    setBusy(false);
    if (!r.ok) { setNote(r.reason); return null; }
    if (sources.some((x) => x.docNo === r.source.docNo)) { setNote(`${r.source.docNo} is already in the list.`); return null; }
    setAdded((a) => [...a, r.source]);
    setMore(''); setNote(null);
    return r.source;
  };
  return { sources, more, setMore, note, busy, add };
}

const fmtRmPlain = (sen: number): string => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const CONVERT_LABEL = 'Convert from another SO';
export const CONVERTED_METHOD = 'converted';

export type ConvertPick = { docNo: string; amountSen: number };

export const convertParamOf = (picks: ConvertPick[]): string =>
  picks.filter((p) => p.docNo && p.amountSen > 0).map((p) => `${p.docNo}:${p.amountSen}`).join(',');

export const convertPicksFrom = (param: string | null | undefined): ConvertPick[] =>
  String(param ?? '').split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => {
    const at = s.lastIndexOf(':');
    if (at <= 0) return [];
    const docNo = s.slice(0, at);
    const amountSen = Number(s.slice(at + 1));
    return Number.isInteger(amountSen) && amountSen > 0 ? [{ docNo, amountSen }] : [];
  });

export const newOrderWithMoneyHref = (copyFrom: string, picks: ConvertPick[]): string =>
  `/scm/sales-orders/new?copyFrom=${encodeURIComponent(copyFrom)}&convert=${encodeURIComponent(convertParamOf(picks))}`;
