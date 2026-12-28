import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

export type ChargeFigures = {
  lines: number; grossSen: number; feeSen: number; netSen: number; feePct: number;
  bankChargeSen: number; chargeSen: number; chargePct: number;
};
export type ChargeReport = ChargeFigures & { batchId: number; fileName: string | null; periodFrom: string | null; periodTo: string | null };
export type ChargePayment = { id: string; docNo: string; paidOn: string; amountSen: number; subType: string | null };
export type ChargeAcquirer = ChargeFigures & { month: string; acquirer: string; reports: ChargeReport[]; payments?: ChargePayment[] };
export type ChargeMonth = ChargeFigures & { month: string; acquirers: ChargeAcquirer[] };
export type MerchantChargesReport = {
  from: string; to: string; confirmedOnly: boolean; acquirer: string | null;
  months: ChargeMonth[]; totals: ChargeFigures;
};

export const CASH_CHANNEL = 'CASH';
export const ONLINE_CHANNEL = 'ONLINE';
export const channelLabel = (acquirer: string): string =>
  (acquirer === CASH_CHANNEL ? 'Cash' : acquirer === ONLINE_CHANNEL ? 'Online' : acquirer);
export const channelOrder = (a: string, b: string): number => {
  const rank = (x: string) => (x === CASH_CHANNEL ? 1 : x === ONLINE_CHANNEL ? 2 : 0);
  return rank(a) - rank(b) || a.localeCompare(b);
};
export const paymentFigures = (p: ChargePayment): ChargeFigures => ({
  lines: 1, grossSen: p.amountSen, feeSen: 0, netSen: p.amountSen, feePct: 0, bankChargeSen: 0, chargeSen: 0, chargePct: 0,
});

export const merchantChargesPath = (from: string, to: string, acquirer: string | null, confirmedOnly: boolean): string =>
  `/accounting/reports/merchant-charges?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
  + (acquirer ? `&acquirer=${encodeURIComponent(acquirer)}` : '')
  + (confirmedOnly ? '&confirmed=1' : '');

export const useMerchantChargesReport = (from: string, to: string, acquirer: string | null, confirmedOnly: boolean) => useQuery({
  queryKey: ['report-merchant-charges', from, to, acquirer, confirmedOnly],
  queryFn: () => authedFetch<MerchantChargesReport>(merchantChargesPath(from, to, acquirer, confirmedOnly)),
  enabled: Boolean(from && to),
  staleTime: 30_000,
  retry: retryUnlessClientError,
});
