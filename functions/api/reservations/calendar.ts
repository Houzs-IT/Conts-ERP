import { OTA_CHANNELS, SALES_CHANNELS, upliftFor, defaultUpliftShare } from '../../_lib/channelPrice';
import { loadPricing, pricesFor, holidayNight, applyPricingDefaults } from '../../_lib/unitPricing';
import { holidaysReady, listHolidays } from '../../_lib/holidays';
import { type Env, all, json, fail } from '../../_lib/db';
import { rentalOnly } from '../../_lib/unitPurpose';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { accessFor, canManage, refusalFor } from '../../_lib/access';
import { demoOn, tablesFor, sourceSql, sampleOf } from '../../_lib/demo';
import { movesReadyIn, reservationParts, partMoney } from '../../_lib/unitMoves';

/** A unit counts as on a booking site if it had a booking from it within this many days. */
const CHANNEL_LOOKBACK_DAYS = 180;

const MAX_CALENDAR_DAYS = 92;

/** GET /api/reservations/calendar?from=&to=[&property=] — units, bookings and blocks over the window, plus rates.
 *  With `property` (a building id) only that building's units come back; `buildings` always lists every
 *  building with its unit count, for the building filter. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'The calendar is not available to cleaners and technicians.', 403);
  const commission = await applyPricingDefaults(env);

  const url = new URL(request.url);
  const from = url.searchParams.get('from') ?? new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const to = url.searchParams.get('to') ?? from;
  const property = url.searchParams.get('property') || null;
  // The board shows 30 nights. A window is capped so one request cannot pull every booking and rate of every unit
  // for years (a year was 1.35 MB and 8 queries over the whole table; at Workers' limits that is the 503 Houzs hit).
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  if (!ymd.test(from) || !ymd.test(to) || to < from) return fail('VALIDATION', 'Pick a start and end date, the end on or after the start.', 422);
  if ((Date.parse(to) - Date.parse(from)) / 864e5 + 1 > MAX_CALENDAR_DAYS) return fail('VALIDATION', `Show at most ${MAX_CALENDAR_DAYS} days at a time.`, 422);

  // Showroom and warehouse units take no reservations (0125).
  const rental = await rentalOnly(env);
  // Demo mode shows the sample units and stays with the real ones; which booking sites a unit is on stays real.
  const demo = await demoOn(env, request, session);
  const t = tablesFor(demo);
  const [allUnits, onChannel, connected, onHostPlatform] = await Promise.all([
    all<any>(env, `
      SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.base_rate, u.weekend_rate, u.property_id, u.channex_property_id, p.name AS property_name
      FROM ${t.units} u JOIN properties p ON p.id = u.property_id
      WHERE 1 = 1${rental}
      ORDER BY p.name, u.unit_number`),
    // Which booking sites each unit is on, so the board shows a rate row only for those. A connection made
    // through Channex (channex_channels: written on connect, removed on disconnect) is the truth; the
    // per-OTA rate plans on units are created for all three sites at once, and unit_channels is never
    // written by the app, so neither says where a unit is listed. A unit with a booking from a site in the
    // last 180 days (or a future one) also counts: units imported from HostPlatform have bookings but no
    // Channex connection yet.
    all<{ unit_id: string; channel: string }>(env, `
      SELECT unit_id, ota AS channel FROM channex_channels
      UNION
      SELECT unit_id, channel FROM reservations
      WHERE channel IN ('airbnb','booking_com','agoda') AND check_out >= ?`,
      new Date(Date.now() - CHANNEL_LOOKBACK_DAYS * 864e5).toISOString().slice(0, 10)),
    // The booking sites the unit is actually connected to: only these get a price sent, so only these show one.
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

  // `to` is the last night shown, so a stay that starts on it is on the board too (it was left out: the last day
  // looked free, e.g. an owner stay checking in on 30 Dec in a 1–30 Dec view).
  // A guest who moved to another unit part-way (Unit report, unitMoves.ts) shows on each unit for its own nights
  // (chew, 8 Dec 2026). Demo mode's sample tables have no moves.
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
  // The price rule with holidays and each channel's rule (channelPrice.ts): every channel's price per level, and the
  // nights each unit sells at its holiday level.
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
    // channels: the booking sites the unit is on, in a fixed order. The direct (web) rate is always shown.
    buildings: [...buildingMap.values()],
    units: units.map(u => ({ id: u.id, unitNumber: u.unit_number, propertyId: u.property_id, propertyName: u.property_name, channels: channelsOf(u.id), linked: OTA_CHANNELS.filter(ch => connectedSet.has(`${u.id}:${ch}`)),
      // The dot beside the unit (owner, 2 Nov 2026): a live Channex channel, a Channex property with no channel left (it was
      // disconnected), or never set up.
      channex: OTA_CHANNELS.some(ch => connectedSet.has(`${u.id}:${ch}`)) ? 'connected' : u.channex_property_id ? 'disconnected' : hostPlatformSet.has(u.id) ? 'hostplatform' : 'none' })),
    baseRate: Object.fromEntries(units.map(u => [u.id, Number(u.base_rate)])),
    // What a night costs on a channel when it has no price of its own: the night's web price (weekendRate on
    // Friday and Saturday when the unit has one, else baseRate) plus that channel's uplift. A default uplift is a
    // share of the web price, so weekend nights carry their own (weekendUplifts). Same rule as the Pricing page
    // and Channex (channelPrice.ts).
    weekendRate: Object.fromEntries(units.map(u => [u.id, weekendOf(u)])),
    uplifts: Object.fromEntries(units.flatMap(u => OTA_CHANNELS.map(ch => [`${u.id}:${ch}`, upliftFor(ch, Number(u.base_rate), upliftOf.get(`${u.id}:${ch}`))]))),
    weekendUplifts: Object.fromEntries(units.flatMap(u => OTA_CHANNELS.map(ch => [`${u.id}:${ch}`, upliftFor(ch, weekendOf(u) ?? Number(u.base_rate), upliftOf.get(`${u.id}:${ch}`))]))),
    // For pricing new web prices in Rate update: uplifts set by hand, and the share each site adds otherwise.
    savedUplifts: Object.fromEntries(uplifts.map(x => [`${x.unit_id}:${x.channel}`, Number(x.uplift)])),
    upliftShares: Object.fromEntries(OTA_CHANNELS.map(ch => [ch, defaultUpliftShare(ch)])),
    // Each site's commission in percent (Settings > Pricing), for what is kept after the site's cut.
    commission,
    canSetRates,
    // Each channel's standard price per level, keyed "unitId:channel" (web is direct): { base, weekend, holiday }.
    // A night with no custom price sells at holiday (when listed in holidayNights and the channel has one), else
    // weekend on Friday and Saturday, else base. This supersedes uplifts/weekendUplifts, kept for older screens.
    levelPrices: Object.fromEntries(units.flatMap(u => { const p = pricing.get(u.id); return p ? SALES_CHANNELS.map(ch => [`${u.id}:${ch}`, pricesFor(p, ch)]) : []; })),
    holidayNights: Object.fromEntries(units.map(u => { const p = pricing.get(u.id); return [u.id, p ? windowNights.filter(d => holidayNight(p, d)) : []]; }).filter(([, d]) => d.length)),
    // Each channel's rule where it is not the default, keyed "unitId:channel", for Rate update's example prices.
    channelRules: Object.fromEntries(units.flatMap(u => { const p = pricing.get(u.id); return p ? OTA_CHANNELS.filter(ch => p.rules[ch].mode !== 'default').map(ch => [`${u.id}:${ch}`, p.rules[ch]]) : []; })),
    holidays: holidays.map(h => ({ date: h.date, name: h.name, state: h.state })),
    // Nights priced by hand, keyed "unitId:channel:date" (channel 'web' is the direct rate).
    rates: Object.fromEntries(rates.map(r => [`${r.unit_id}:${r.channel}:${r.rate_date}`, Number(r.rate)])),
    // Nights with a minimum stay above one or closed for sale, keyed "unitId:date".
    restrictions: Object.fromEntries(restr.map(r => [`${r.unit_id}:${r.rate_date}`, { minStay: r.min_stay ?? 1, stopSell: !!r.stop_sell }])),
    blocks: blocks.map(b => {
      const gross = Number(b.gross_booking_value), fee = Number(b.channel_fee ?? 0);
      // A moved guest's bar is this unit's nights and their share of the host payout; `moved` keeps the whole reservation.
      const part = b.moved_side ? partMoney(gross, fee, { side: b.moved_side, movedOn: b.moved_on, stayIn: b.stay_in, stayOut: b.stay_out }) : null;
      return {
        id: b.id, ...(sampleOf(b.demo_source) ? { sample: sampleOf(b.demo_source) } : {}), unitId: b.unit_id, channel: b.channel, state: b.state,
        guestName: b.guest_name || (b.channel === 'maintenance_block' ? (b.notes ?? 'Blocked') : ''),
        checkIn: b.check_in, checkOut: b.check_out,
        grossBookingValue: part ? part.gross : gross, channelFee: part ? part.fee : fee, ref: b.external_ref,
        // The note is already the block's name when there is no guest; sending it twice doubles the payload.
        reason: b.guest_name || b.channel !== 'maintenance_block' ? b.notes : null,
        blockReason: b.block_reason ?? null,
        ...(part ? { moved: { side: b.moved_side, on: b.moved_on, building: b.moved_building ?? '', unit: b.moved_unit ?? '',
          stay: { checkIn: b.stay_in, checkOut: b.stay_out, grossBookingValue: gross, channelFee: fee } } } : {}),
      };
    }),
  });
};
