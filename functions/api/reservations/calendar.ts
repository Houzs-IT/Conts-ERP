import { OTA_CHANNELS, SALES_CHANNELS, upliftFor, defaultUpliftShare } from '../../_lib/channelPrice';
import { loadPricing, pricesFor, holidayNight, applyPricingDefaults } from '../../_lib/unitPricing';
import { holidaysReady, listHolidays } from '../../_lib/holidays';
import { type Env, all, json, fail } from '../../_lib/db';
import { rentalOnly } from '../../_lib/unitPurpose';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { accessFor, canManage, refusalFor } from '../../_lib/access';
import { demoOn, tablesFor, sourceSql, sampleOf } from '../../_lib/demo';
import { movesReadyIn, reservationParts, partMoney } from '../../_lib/unitMoves';

const CHANNEL_LOOKBACK_DAYS = 180;

const MAX_CALENDAR_DAYS = 92;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'The calendar is not available to cleaners and technicians.', 403);
  const commission = await applyPricingDefaults(env);

  const url = new URL(request.url);
  const from = url.searchParams.get('from') ?? new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const to = url.searchParams.get('to') ?? from;
  const property = url.searchParams.get('property') || null;
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  if (!ymd.test(from) || !ymd.test(to) || to < from) return fail('VALIDATION', 'Pick a start and end date, the end on or after the start.', 422);
  if ((Date.parse(to) - Date.parse(from)) / 864e5 + 1 > MAX_CALENDAR_DAYS) return fail('VALIDATION', `Show at most ${MAX_CALENDAR_DAYS} days at a time.`, 422);

  const rental = await rentalOnly(env);
  const demo = await demoOn(env, request, session);
  const t = tablesFor(demo);
  const [allUnits, onChannel, connected, onHostPlatform] = await Promise.all([
    all<any>(env, `
      SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.base_rate, u.weekend_rate, u.property_id, u.channex_property_id, p.name AS property_name
      FROM ${t.units} u JOIN properties p ON p.id = u.property_id
      WHERE 1 = 1${rental}
      ORDER BY p.name, u.unit_number`),
    all<{ unit_id: string; channel: string }>(env, `
      SELECT unit_id, ota AS channel FROM channex_channels
      UNION
      SELECT unit_id, channel FROM reservations
      WHERE channel IN ('airbnb','booking_com','agoda') AND check_out >= ?`,
      new Date(Date.now() - CHANNEL_LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10)),
    all<{ unit_id: string; ota: string }>(env, 'SELECT unit_id, ota FROM channex_channels'),
    // Units HostPlatform still manages: a booking pulled from it (hp-res-) recently or ahead. Their bookings come in,
    // but prices and closures are not sent from here.
    all<{ unit_id: string }>(env, `SELECT DISTINCT unit_id FROM reservations WHERE id LIKE 'hp-res-%' AND check_out >= ?`,
      new Date(Date.now() - CHANNEL_LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10)),
  ]);
  const hostPlatformSet = new Set(onHostPlatform.map(r => r.unit_id));
  const connectedSet = new Set(connected.map(r => `${r.unit_id}:${r.ota}`));
  const onChannelSet = new Set(onChannel.map(r => `${r.unit_id}:${r.channel}`));
  const channelsOf = (unitId: string) => OTA_CHANNELS.filter(ch => onChannelSet.has(`${unitId}:${ch}`));

  const buildingMap = new Map<string, { id: string; name: string; units: number }>();
  for (const u of allUnits) {
    const b = buildingMap.get(u.property_id) ?? { id: u.property_id, name: u.property_name, units: 0 };
    b.units++; buildingMap.set(u.property_id, b);
  }
  const units = property ? allUnits.filter(u => u.property_id === property) : allUnits;
  const scoped = (col: string) => (property ? ` AND ${col} IN (SELECT id FROM ${t.units} WHERE property_id = ?)` : '');
  const scopeArgs = property ? [property] : [];

  const parts = reservationParts(['id', 'channel', 'state', 'gross_booking_value', 'channel_fee', 'external_ref', 'notes', 'block_reason', 'guest_id',
    ...(demo ? ['demo_source'] : [])], !demo && await movesReadyIn(env), t.reservations);
  const blocks = await all<any>(env, `
    SELECT r.id, r.unit_id, r.channel, r.state, r.check_in, r.check_out, r.gross_booking_value, r.channel_fee,
           r.external_ref, r.notes, r.block_reason, COALESCE(g.full_name, '') AS guest_name, ${sourceSql(demo, 'r')} AS demo_source,
           r.stay_in, r.stay_out, r.moved_on, r.moved_side, op.name AS moved_building, COALESCE(NULLIF(ou.unit_code, ''), ou.unit_number) AS moved_unit
    FROM ${parts} r
    LEFT JOIN ${t.guests} g ON g.id = r.guest_id
    LEFT JOIN units ou ON ou.id = r.moved_other LEFT JOIN properties op ON op.id = ou.property_id
    WHERE r.check_out > ? AND r.check_in <= ? AND r.state NOT IN ('cancelled', 'no_show')${scoped('r.unit_id')}
    ORDER BY r.check_in`, from, to, ...scopeArgs);

  const [rates, uplifts, restr] = await Promise.all([
    all<any>(env, `SELECT unit_id, channel, rate_date, rate FROM channel_rates WHERE rate_date >= ? AND rate_date <= ?${scoped('unit_id')}`, from, to, ...scopeArgs),
    all<any>(env, `SELECT unit_id, channel, uplift FROM channel_uplifts WHERE true${scoped('unit_id')}`, ...scopeArgs),
    all<any>(env, `SELECT unit_id, rate_date, min_stay, stop_sell FROM unit_restrictions WHERE rate_date >= ? AND rate_date <= ? AND (min_stay > 1 OR stop_sell)${scoped('unit_id')}`, from, to, ...scopeArgs),
  ]);
  const upliftOf = new Map(uplifts.map(x => [`${x.unit_id}:${x.channel}`, x.uplift]));
  const [pricing, holidays] = await Promise.all([
    loadPricing(env, units.map(u => u.id), from, to),
    (async () => ((await holidaysReady(env)) ? listHolidays(env, from, to) : []))(),
  ]);
  const windowNights: string[] = [];
  for (let d = from; d <= to && windowNights.length < MAX_CALENDAR_DAYS + 1; d = new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)) windowNights.push(d);
  // Whether this person may change prices: the same rule PUT /rates and POST /rates/bulk apply, so the board can
  // hide Change price and Rate update instead of offering a button that answers 403.
  const ratesAccess = await accessFor(env, session, '/api/rates', 'GET');
  const canSetRates = canManage(session.role, ratesAccess) && !refusalFor(ratesAccess, 'POST');
  const weekendOf = (u: any) => (u.weekend_rate == null ? null : Number(u.weekend_rate));

  return json({
    from, to, property, demo,
    generatedAt: new Date().toISOString(),
    buildings: [...buildingMap.values()],
    units: units.map(u => ({ id: u.id, unitNumber: u.unit_number, propertyId: u.property_id, propertyName: u.property_name, channels: channelsOf(u.id), linked: OTA_CHANNELS.filter(ch => connectedSet.has(`${u.id}:${ch}`)),
      channex: OTA_CHANNELS.some(ch => connectedSet.has(`${u.id}:${ch}`)) ? 'connected' : u.channex_property_id ? 'disconnected' : hostPlatformSet.has(u.id) ? 'hostplatform' : 'none' })),
    baseRate: Object.fromEntries(units.map(u => [u.id, Number(u.base_rate)])),
    weekendRate: Object.fromEntries(units.map(u => [u.id, weekendOf(u)])),
    uplifts: Object.fromEntries(units.flatMap(u => OTA_CHANNELS.map(ch => [`${u.id}:${ch}`, upliftFor(ch, Number(u.base_rate), upliftOf.get(`${u.id}:${ch}`))]))),
    weekendUplifts: Object.fromEntries(units.flatMap(u => OTA_CHANNELS.map(ch => [`${u.id}:${ch}`, upliftFor(ch, weekendOf(u) ?? Number(u.base_rate), upliftOf.get(`${u.id}:${ch}`))]))),
    savedUplifts: Object.fromEntries(uplifts.map(x => [`${x.unit_id}:${x.channel}`, Number(x.uplift)])),
    upliftShares: Object.fromEntries(OTA_CHANNELS.map(ch => [ch, defaultUpliftShare(ch)])),
    commission,
    canSetRates,
    levelPrices: Object.fromEntries(units.flatMap(u => { const p = pricing.get(u.id); return p ? SALES_CHANNELS.map(ch => [`${u.id}:${ch}`, pricesFor(p, ch)]) : []; })),
    holidayNights: Object.fromEntries(units.map(u => { const p = pricing.get(u.id); return [u.id, p ? windowNights.filter(d => holidayNight(p, d)) : []]; }).filter(([, d]) => d.length)),
    channelRules: Object.fromEntries(units.flatMap(u => { const p = pricing.get(u.id); return p ? OTA_CHANNELS.filter(ch => p.rules[ch].mode !== 'default').map(ch => [`${u.id}:${ch}`, p.rules[ch]]) : []; })),
    holidays: holidays.map(h => ({ date: h.date, name: h.name, state: h.state })),
    rates: Object.fromEntries(rates.map(r => [`${r.unit_id}:${r.channel}:${r.rate_date}`, Number(r.rate)])),
    restrictions: Object.fromEntries(restr.map(r => [`${r.unit_id}:${r.rate_date}`, { minStay: r.min_stay ?? 1, stopSell: !!r.stop_sell }])),
    blocks: blocks.map(b => {
      const gross = Number(b.gross_booking_value), fee = Number(b.channel_fee ?? 0);
      const part = b.moved_side ? partMoney(gross, fee, { side: b.moved_side, movedOn: b.moved_on, stayIn: b.stay_in, stayOut: b.stay_out }) : null;
      return {
        id: b.id, ...(sampleOf(b.demo_source) ? { sample: sampleOf(b.demo_source) } : {}), unitId: b.unit_id, channel: b.channel, state: b.state,
        guestName: b.guest_name || (b.channel === 'maintenance_block' ? (b.notes ?? 'Blocked') : ''),
        checkIn: b.check_in, checkOut: b.check_out,
        grossBookingValue: part ? part.gross : gross, channelFee: part ? part.fee : fee, ref: b.external_ref,
        reason: b.guest_name || b.channel !== 'maintenance_block' ? b.notes : null,
        blockReason: b.block_reason ?? null,
        ...(part ? { moved: { side: b.moved_side, on: b.moved_on, building: b.moved_building ?? '', unit: b.moved_unit ?? '',
          stay: { checkIn: b.stay_in, checkOut: b.stay_out, grossBookingValue: gross, channelFee: fee } } } : {}),
      };
    }),
  });
};
