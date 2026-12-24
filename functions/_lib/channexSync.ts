import { type Env, one, run, mytToday } from './db';
import { enqueueAvailability, enqueueRestrictions } from './channexQueue';
import { channexCreateRatePlan } from './channex';
import { OTA_CHANNELS, type SalesChannel } from './channelPrice';
import { loadPricing, standardPrice } from './unitPricing';
import { purposeOf } from './unitPurpose';

export interface ChannexMapping { propertyId: string; roomTypeId: string; ratePlanId: string; ratePlans: Partial<Record<SalesChannel, string>> }

const OTA_PLAN_TITLE: Record<typeof OTA_CHANNELS[number], string> = { airbnb: 'Airbnb', booking_com: 'Booking.com', agoda: 'Agoda' };
const OTA_PLAN_COLUMN: Record<typeof OTA_CHANNELS[number], string> = { airbnb: 'channex_rate_plan_airbnb', booking_com: 'channex_rate_plan_booking_com', agoda: 'channex_rate_plan_agoda' };

export async function channexMappingFor(env: Env, unitId: string): Promise<ChannexMapping | null> {
  const u = await one<{ channex_property_id: string | null; channex_room_type_id: string | null; channex_rate_plan_id: string | null; channex_rate_plan_airbnb: string | null; channex_rate_plan_booking_com: string | null; channex_rate_plan_agoda: string | null }>(
    env, 'SELECT channex_property_id, channex_room_type_id, channex_rate_plan_id, channex_rate_plan_airbnb, channex_rate_plan_booking_com, channex_rate_plan_agoda FROM units WHERE id = ?', unitId);
  if (!u?.channex_property_id || !u.channex_room_type_id || !u.channex_rate_plan_id) return null;
  if ((await purposeOf(env, unitId)) !== 'rental') return null;
  return {
    propertyId: u.channex_property_id, roomTypeId: u.channex_room_type_id, ratePlanId: u.channex_rate_plan_id,
    ratePlans: {
      web: u.channex_rate_plan_id,
      ...(u.channex_rate_plan_airbnb ? { airbnb: u.channex_rate_plan_airbnb } : {}),
      ...(u.channex_rate_plan_booking_com ? { booking_com: u.channex_rate_plan_booking_com } : {}),
      ...(u.channex_rate_plan_agoda ? { agoda: u.channex_rate_plan_agoda } : {}),
    },
  };
}

export async function ensureOtaRatePlans(env: Env, unitId: string): Promise<ChannexMapping | null> {
  const m = await channexMappingFor(env, unitId);
  if (!m) return null;
  const missing = OTA_CHANNELS.filter(c => !m.ratePlans[c]);
  if (!missing.length) return m;

  const u = await one<{ base_rate: number; max_guests: number }>(env, 'SELECT base_rate, max_guests FROM units WHERE id = ?', unitId);
  const today = mytToday();
  const pricing = (await loadPricing(env, [unitId], today, today)).get(unitId);
  for (const channel of missing) {
    const res = await channexCreateRatePlan(env, {
      propertyId: m.propertyId, roomTypeId: m.roomTypeId, maxGuests: Math.max(1, Number(u?.max_guests) || 2),
      rate: Math.max(1, pricing ? standardPrice(pricing, channel, today) : Number(u?.base_rate ?? 0)) / 100, title: OTA_PLAN_TITLE[channel],
    });
    const id = res.body?.data?.id;
    if (!res.ok || !id) throw new Error(`Channex refused the ${OTA_PLAN_TITLE[channel]} rate plan (${res.status})`);
    await run(env, `UPDATE units SET ${OTA_PLAN_COLUMN[channel]} = ? WHERE id = ?`, id, unitId);
    m.ratePlans[channel] = id;
  }
  return m;
}

export function syncRateIfLinked(env: Env, unitId: string, dateFrom: string, rateSen: number, dateTo = dateFrom, channel: SalesChannel = 'web'): Promise<void> {
  return enqueueRestrictions(env, unitId, dateFrom, dateTo, { rateSen }, channel);
}

export function syncAvailabilityIfLinked(env: Env, unitId: string, dateFrom: string, dateToExclusive: string, available: boolean): Promise<void> {
  const lastNight = new Date(Date.parse(dateToExclusive) - 864e5).toISOString().slice(0, 10);
  return enqueueAvailability(env, unitId, dateFrom, lastNight, available ? 1 : 0);
}

export function syncRestrictionsIfLinked(env: Env, unitId: string, dateFrom: string, dateTo: string, r: { minStay?: number; stopSell?: boolean }): Promise<void> {
  return enqueueRestrictions(env, unitId, dateFrom, dateTo, r);
}
