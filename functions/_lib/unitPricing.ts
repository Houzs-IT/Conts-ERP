import { type Env, all } from './db';
import { UPLIFT_FALLBACK, setDefaultUplifts, fixUpliftsWhen } from './channelPrice';
import { inReview } from './reviewSide';

fixUpliftsWhen(inReview);
import { hasColumn } from './auth';
import { holidayDatesByUnit } from './holidays';
import {
  OTA_CHANNELS, SALES_CHANNELS, ruleFromRow, levelPrices, priceOn, isHolidayNight, DEFAULT_RULE,
  type ChannelRule, type LevelPrices, type OtaChannel, type SalesChannel, type UnitLevels,
} from './channelPrice';

export interface UnitPricing {
  unitId: string;
  levels: UnitLevels;
  rules: Record<OtaChannel, ChannelRule>;
  holidays: Set<string>;
  state: string | null;
}

export const pricingReady = (env: Env): Promise<boolean> => hasColumn(env, 'units', 'holiday_rate');
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const IN = 'IN (SELECT jsonb_array_elements_text(?::text::jsonb))';

export async function loadPricing(env: Env, unitIds: string[], from: string, to: string): Promise<Map<string, UnitPricing>> {
  await applyPricingDefaults(env);
  const out = new Map<string, UnitPricing>();
  if (!unitIds.length) return out;
  const ready = await pricingReady(env);
  const ids = JSON.stringify([...new Set(unitIds)]);
  const [units, rows] = await Promise.all([
    all<{ id: string; base_rate: number; weekend_rate: number | null; holiday_rate?: number | null; holiday_eve?: boolean; state: string | null }>(env, `
      SELECT u.id, u.base_rate, u.weekend_rate, ${ready ? 'u.holiday_rate, u.holiday_eve,' : ''} p.state
      FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id ${IN}`, ids),
    all<{ unit_id: string; channel: string; uplift: unknown; mode?: unknown; percent?: unknown; fixed_base?: unknown; fixed_weekend?: unknown; fixed_holiday?: unknown }>(env, `
      SELECT unit_id, channel, uplift${ready ? ', mode, percent, fixed_base, fixed_weekend, fixed_holiday' : ''} FROM channel_uplifts WHERE unit_id ${IN}`, ids),
  ]);
  const holidays = await holidayDatesByUnit(env, units.map(u => ({ id: u.id, state: u.state })), from, addDays(to, 1));
  for (const u of units) {
    const rules = Object.fromEntries(OTA_CHANNELS.map(ch => [ch, ruleFromRow(rows.find(r => r.unit_id === u.id && r.channel === ch))])) as Record<OtaChannel, ChannelRule>;
    out.set(u.id, {
      unitId: u.id, state: u.state, rules, holidays: holidays.get(u.id) ?? new Set(),
      levels: {
        base: Number(u.base_rate), weekend: u.weekend_rate == null ? null : Number(u.weekend_rate),
        holiday: u.holiday_rate == null ? null : Number(u.holiday_rate), holidayEve: !!u.holiday_eve,
      },
    });
  }
  return out;
}

export const pricesFor = (p: UnitPricing, channel: string): LevelPrices =>
  levelPrices(channel, p.levels, channel === 'web' ? DEFAULT_RULE : p.rules[channel as OtaChannel] ?? DEFAULT_RULE);

export const holidayNight = (p: UnitPricing, date: string) => isHolidayNight(date, p.holidays, p.levels.holidayEve);

export const standardPrice = (p: UnitPricing, channel: string, date: string): number => priceOn(pricesFor(p, channel), date, holidayNight(p, date));

export const grid = (p: UnitPricing): Record<SalesChannel, LevelPrices> =>
  Object.fromEntries(SALES_CHANNELS.map(ch => [ch, pricesFor(p, ch)])) as Record<SalesChannel, LevelPrices>;

export const COMMISSION_FALLBACK: Readonly<Record<string, number>> = { airbnb: 15, booking_com: 15, agoda: 18 };
const SETTING_OF: Record<string, string> = { airbnb: 'airbnb', booking_com: 'bookingCom', agoda: 'agoda' };
let pricingSeen: { at: number; commission: Record<string, number> } | null = null;

export async function applyPricingDefaults(env: Env): Promise<Record<string, number>> {
  if (env.REVIEW) return { ...COMMISSION_FALLBACK };
  if (pricingSeen && Date.now() - pricingSeen.at < 60_000) return pricingSeen.commission;
  const commission: Record<string, number> = { ...COMMISSION_FALLBACK };
  const uplift: Record<string, number> = { ...UPLIFT_FALLBACK };
  try {
    const rows = await all<{ key: string; value: string }>(env, `SELECT key, value FROM settings WHERE key LIKE 'locale.%'`);
    const map = new Map(rows.map(r => [r.key, Number(r.value)]));
    for (const [ch, name] of Object.entries(SETTING_OF)) {
      const c = map.get(`locale.${name}Commission`), up = map.get(`locale.${name}Uplift`);
      if (c !== undefined && Number.isFinite(c)) commission[ch] = c;
      if (up !== undefined && Number.isFinite(up)) uplift[ch] = up / 100;
    }
  } catch { /* the settings table not reachable: the built-in figures stand */ }
  setDefaultUplifts(uplift);
  pricingSeen = { at: Date.now(), commission };
  return commission;
}
