import type { BookingChannel } from './types';

export const COMMISSION: Record<'airbnb' | 'booking_com' | 'agoda', number> = { airbnb: 15, booking_com: 15, agoda: 18 };

export const isWeekendIso = (d: string) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 5 || w === 6; };

export function upliftOver(channel: 'web' | BookingChannel, webSen: number, saved: number | undefined, share: number | undefined) {
  if (channel === 'web' || channel === 'direct') return 0;
  return saved !== undefined ? saved : Math.round(webSen * (share ?? 0));
}

export interface LevelPrices { base: number; weekend: number; holiday: number | null }
export interface ChannelRule { mode: 'default' | 'amount' | 'percent' | 'fixed'; uplift?: number | null; percent?: number | null; fixedBase?: number | null; fixedWeekend?: number | null; fixedHoliday?: number | null }

export function standardOn(lp: LevelPrices, date: string, holiday: boolean): number {
  if (holiday && lp.holiday != null) return lp.holiday;
  return isWeekendIso(date) ? lp.weekend : lp.base;
}

export function channelOver(channel: 'web' | BookingChannel, webSen: number, rule: ChannelRule | undefined, saved: number | undefined, share: number | undefined, unitBase: number): number {
  if (channel === 'web' || channel === 'direct') return 0;
  if (rule?.mode === 'percent') return Math.round(webSen * Number(rule.percent ?? 0) / 100);
  if (rule?.mode === 'fixed') return unitBase > 0 && rule.fixedBase ? Math.round(webSen * rule.fixedBase / unitBase) - webSen : 0;
  return upliftOver(channel, webSen, rule?.mode === 'amount' ? Number(rule.uplift ?? 0) : saved, share);
}
