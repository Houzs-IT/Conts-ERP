import { isPayHidden, maySeeCleanerPay, maySetServicePrices } from '../../_lib/cleaningPowers';
import { type Env, all, one, run, json, fail, audit, nowIso, mytToday, transaction } from '../../_lib/db';
import { requireSession, isFieldRole, hasColumn } from '../../_lib/auth';
import { hasCleanPrices, priceBook, layoutKey, PRICE_KINDS } from '../../_lib/cleaningPrices';
import { hasServicePrices, serviceBook, hasDatedUnitPrices, hasPriceByBed, hasGuestPrices, bedPricingMode, isDayStr, FROM_THE_START } from '../../_lib/servicePrices';
import { bedSizes } from '../../_lib/bedSizes';
import { NO_BEDS, countedBeds, parseBeds } from '../../_lib/bedPricing';
import { bedsLabel } from '../../_lib/unitPurpose';
import { repricePlan, applyReprice } from '../../_lib/cleanReprice';
import { planReprice, repriceSummary, type RepricePreview } from '../../../src/lib/cleanReprice';

/** A unit's own prices that are not history: each item's row in force today (unless it means the list price) and every
 *  row still to come. The unit's Scheduled changes panel. */
async function unitChanges(env: Env, unitId: string, showPay: boolean) {
  const rows = await all<any>(env, `SELECT o.item_id, s.name, s.domain, s.clean_kind, o.effective_from, o.owner_price, o.internal_cost
    FROM unit_service_prices o JOIN service_items s ON s.id = o.item_id WHERE o.unit_id = ? ORDER BY o.effective_from DESC`, unitId);
  const today = mytToday(), seen = new Set<string>();
  // A clean item's internal cost is cleaner pay: blanked first, so a row that only changes pay reads as nothing.
  return rows.map(r => (!showPay && r.domain === 'cleaning' ? { ...r, internal_cost: null } : r)).filter(r => {
    if (r.effective_from > today) return true;
    if (seen.has(r.item_id)) return false;
    seen.add(r.item_id);
    return r.owner_price != null || r.internal_cost != null;
  }).map(r => ({ itemId: r.item_id, name: r.name, domain: r.domain, cleanKind: r.clean_kind, effectiveFrom: r.effective_from,
    ownerPrice: r.owner_price, internalCost: r.internal_cost, scheduled: r.effective_from > today }));
}

/** GET /api/housekeeping/unit-prices — every unit with its layout and, per clean type, the cleaner's pay and the charge
 *  per clean that apply today (its own override, else the price table), and where they come from. `?unitId=` answers for
 *  that one unit only (the unit's Details tab), and for management with its own prices now and to come. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Only the office sees cleaning prices.', 403);
  if (!(await hasCleanPrices(env))) return json({ ready: false, rows: [], mayEdit: false });
  const layout = (await hasColumn(env, 'units', 'layout_type')) ? 'u.layout_type' : 'NULL::text';
  const beds = (await hasColumn(env, 'units', 'beds')) ? 'u.beds::text' : 'NULL::text';
  const only = new URL(request.url).searchParams.get('unitId');
  const units = await all<any>(env, `
    SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.bedrooms, ${layout} AS layout_type, ${beds} AS beds, p.id AS property_id, p.name AS property_name
    FROM units u JOIN properties p ON p.id = u.property_id ${only ? 'WHERE u.id = ?' : ''} ORDER BY p.name, u.unit_number`, ...(only ? [only] : []));
  // Since Service prices (0127) a unit's own figures are per item: the cleaning item of each clean type.
  const dated = await hasDatedUnitPrices(env);
  const guestReady = await hasGuestPrices(env);
  type Own = { unit_id: string; kind: string; internal_cost: number | null; external_charge: number | null; guest_charge: number | null };
  const own = (await hasServicePrices(env))
    ? await all<Own>(env,
      `SELECT ${dated ? 'DISTINCT ON (o.unit_id, s.clean_kind)' : ''} o.unit_id, s.clean_kind AS kind, o.internal_cost, o.owner_price AS external_charge,
              ${guestReady ? 'o.guest_price' : 'NULL::int'} AS guest_charge
       FROM unit_service_prices o JOIN service_items s ON s.id = o.item_id WHERE s.clean_kind IS NOT NULL AND s.active = 1
       ${dated ? 'AND o.effective_from <= ? ORDER BY o.unit_id, s.clean_kind, o.effective_from DESC' : ''}`, ...(dated ? [mytToday()] : []))
    : await all<Own>(env,
      'SELECT unit_id, kind, internal_cost, external_charge, NULL::int AS guest_charge FROM unit_cleaning_prices');
  const ownAt = new Map(own.map(o => [`${o.unit_id}:${o.kind}`, o]));
  // The unit's old cleaning price (its costs, unit_expenses): what it was charged before the price table, and what a
  // clean still falls back to when the table has no price for it (no beds recorded). Shown beside the new one.
  const oldRows = await all<{ unit_id: string; category: string; amount: number }>(env, `
    SELECT DISTINCT ON (unit_id, category) unit_id, category, amount FROM unit_expenses
    WHERE category IN ('cleaning', 'cleaning_deep') AND amount > 0 ${only ? 'AND unit_id = ?' : ''}
    ORDER BY unit_id, category, sort_order`, ...(only ? [only] : []));
  const showPay = maySeeCleanerPay(session);
  const oldAt = new Map(oldRows.map(r => [`${r.unit_id}:${r.category === 'cleaning_deep' ? 'deep_clean' : 'turnover'}`, Number(r.amount)]));
  const price = await priceBook(env, units.map(u => u.id));
  const sizes = await bedSizes(env);
  const bedPricing = await bedPricingMode(env);
  const byBed = (await hasPriceByBed(env)) && !!(await one(env, `SELECT 1 AS x FROM service_items s JOIN service_item_prices p ON p.item_id = s.id
    WHERE s.by_bed = 1 AND s.active = 1 AND s.clean_kind IS NOT NULL AND (p.layout LIKE ? OR p.layout = ?) AND p.effective_from <= ? LIMIT 1`,
    bedPricing === 'count' ? 'beds:%' : 'bed:%', NO_BEDS, mytToday()));
  return json({
    ready: true, mayEdit: maySetServicePrices(session), showPay, dated, byBed, bedPricing, guestPrices: guestReady,
    ...(only && maySetServicePrices(session) && dated ? { changes: await unitChanges(env, only, showPay) } : {}),
    rows: units.map(u => {
      const key = layoutKey(u.layout_type, u.bedrooms), unitBeds = parseBeds(u.beds);
      return {
        unitId: u.id, unitNumber: u.unit_number, propertyName: u.property_name, buildingId: u.property_id, layout: key,
        // Priced by number of beds, the count is the one the price is read from: floor mattresses and sofa beds left out.
        beds: bedsLabel(unitBeds, sizes) || null, bedCount: bedPricing === 'count' ? countedBeds(unitBeds) : unitBeds.reduce((total, bed) => total + bed.quantity, 0),
        prices: Object.fromEntries(PRICE_KINDS.map(k => {
          const p = price(u.id, k, key), row = ownAt.get(`${u.id}:${k}`);
          const o = row && !showPay ? { ...row, internal_cost: null } : row;
          return [k, { internalCost: showPay ? p.internal : null, externalCharge: p.external, guestCharge: p.guest ?? null, oldCharge: oldAt.get(`${u.id}:${k}`) ?? null, source: p.source,
            // All empty is a dated row that went back to the list price: no override.
            override: o && (o.internal_cost != null || o.external_charge != null || o.guest_charge != null)
              ? { internalCost: o.internal_cost ?? null, externalCharge: o.external_charge ?? null, guestCharge: o.guest_charge ?? null } : null }];
        })),
      };
    }),
  });
};

/** PUT /api/housekeeping/unit-prices { unitId, kind | itemId, internalCost, externalCharge, effectiveFrom?, dryRun? } — a
 *  unit's own figures for one clean type, or one maintenance item by `itemId` (sen; empty in both means the price table
 *  applies). With `effectiveFrom` after today the figures take over on that day; the same day again replaces them.
 *  Without it they replace the unit's figures for every job up to today, and anything scheduled stays; cleans already
 *  charged keep their charge. A clean type's figures may also take effect from today or a day before it (chew, 8 Dec
 *  2026): they then run from that day (the unit's own prices dated after it, up to today, give way) and the cleans
 *  already charged from it change to the new owner price (src/lib/cleanReprice.ts: a final month's charge stays, a
 *  locked Cleaning month refuses the change, the cleaner's pay stays). `dryRun` works that out and changes nothing:
 *  the preview the editor confirms. Needs Set cleaning prices, or Full on Maintenance. */
export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!maySetServicePrices(session)) return fail('FORBIDDEN', 'Setting prices is not in your access.', 403);
  if (!(await hasCleanPrices(env))) return fail('NOT_CONFIGURED', 'Cleaning prices need a system update from IT.', 501);
  const b = await request.json<any>().catch(() => null);
  const byItem = typeof b?.itemId === 'string' && !!b.itemId;
  if (!byItem && !(PRICE_KINDS as readonly string[]).includes(b?.kind)) return fail('VALIDATION', 'Pick the clean type.', 422, { kind: 'Pick the clean type.' });
  const ok = (v: unknown) => v == null || (Number.isInteger(v) && (v as number) >= 0);
  if (!ok(b.internalCost) || !ok(b.externalCharge) || !ok(b.guestCharge)) return fail('VALIDATION', 'Amounts are sen, RM 0.00 or more, or empty.', 422);
  if (!(await one(env, 'SELECT 1 AS x FROM units WHERE id = ?', String(b.unitId ?? '')))) return fail('NOT_FOUND', 'That unit does not exist.', 404);
  const today = mytToday(), from: unknown = b.effectiveFrom ?? null;
  // A day that has begun is for a clean type only: a maintenance item's jobs keep the charge set on each job.
  if (from != null && (!isDayStr(from) || from <= FROM_THE_START || (byItem && from <= today))) {
    const why = byItem || !isDayStr(from) ? 'Pick a day after today.' : 'Pick a later day.';
    return fail('VALIDATION', why, 422, { effectiveFrom: why });
  }
  const begun = isDayStr(from) && from <= today;
  // Without the Cleaner pay grant the pay sent is ignored and the stored one stays (a maintenance item's cost is not pay).
  const keepPay = !byItem && !maySeeCleanerPay(session);
  const dryRun = b.dryRun === true;
  const dated = await hasDatedUnitPrices(env);
  if ((from != null || byItem) && !dated) return fail('NOT_CONFIGURED', 'Dated unit prices need a system update from IT.', 501);
  // Nothing already charged changes from a day still to come (or with no day): the preview is empty.
  if (dryRun && !begun) return json({ dryRun: true, effectiveFrom: isDayStr(from) ? from : null, ...planReprice([], new Set(), new Set()), replaces: [] });
  if (await hasServicePrices(env)) {
    const book = await serviceBook(env, []);
    const item = byItem ? book.items.find(i => i.id === b.itemId && i.domain === 'maintenance' && i.active) : book.itemForKind(b.kind);
    if (!item) return fail('NOT_FOUND', byItem ? 'That maintenance item is not in Service prices.' : 'There is no active cleaning item for that clean type in Service prices.', 404);
    const guestReady = await hasGuestPrices(env);
    const was = await one<any>(env, `SELECT internal_cost, owner_price${guestReady ? ', guest_price' : ''} FROM unit_service_prices WHERE unit_id = ? AND item_id = ?
      ${dated ? 'AND effective_from <= ? ORDER BY effective_from DESC LIMIT 1' : ''}`, b.unitId, item.id, ...(dated ? [from ?? today] : []));
    // A caller that does not send the guest's fee (0257) keeps the unit's own one.
    const guest: number | null = !guestReady ? null : b.guestCharge !== undefined ? b.guestCharge ?? null : was?.guest_price ?? null;
    const internalCost: number | null = keepPay ? was?.internal_cost ?? null : b.internalCost ?? null;
    const empty = internalCost == null && b.externalCharge == null && guest == null;
    if (begun) {
      const figures = { externalCharge: b.externalCharge ?? null, internalCost, guest };
      const before = was ? { internalCost: was.internal_cost, externalCharge: was.owner_price, guestCharge: was.guest_price ?? undefined } : {};
      return priceFromBegunDay(env, session, { unitId: b.unitId, kind: b.kind, itemId: item.id, from: from as string, today, guestReady, figures, before, keepPay, dryRun });
    }
    // All empty from a date is a row of its own: the list price from then on. Without a date it is simply no row.
    if (keepPay && dated && from == null) await chargeKeepingPay(env, session.userId, { unitId: b.unitId, itemId: item.id, today, guestReady, owner: b.externalCharge ?? null, guest });
    else if (empty && from == null) await run(env, `DELETE FROM unit_service_prices WHERE unit_id = ? AND item_id = ? ${dated ? 'AND effective_from <= ?' : ''}`, b.unitId, item.id, ...(dated ? [today] : []));
    else {
      await run(env, `INSERT INTO unit_service_prices (unit_id, item_id, ${dated ? 'effective_from, ' : ''}owner_price, internal_cost, ${guestReady ? 'guest_price, ' : ''}updated_at, updated_by)
        VALUES (?, ?, ${dated ? '?, ' : ''}?, ?, ${guestReady ? '?, ' : ''}?, ?)
        ON CONFLICT (unit_id, item_id${dated ? ', effective_from' : ''}) DO UPDATE SET owner_price = excluded.owner_price, internal_cost = excluded.internal_cost,
          ${guestReady ? 'guest_price = excluded.guest_price, ' : ''}updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        b.unitId, item.id, ...(dated ? [from ?? FROM_THE_START] : []), b.externalCharge ?? null, internalCost, ...(guestReady ? [guest] : []), nowIso(), session.userId);
      if (dated && from == null) await run(env, 'DELETE FROM unit_service_prices WHERE unit_id = ? AND item_id = ? AND effective_from <= ? AND effective_from <> ?', b.unitId, item.id, today, FROM_THE_START);
    }
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'cleaning.unit_price', entityTable: 'units', entityId: b.unitId,
      before: was ? { kind: b.kind, itemId: item.id, internalCost: was.internal_cost, externalCharge: was.owner_price, guestCharge: was.guest_price ?? undefined } : { kind: b.kind, itemId: item.id },
      after: { kind: b.kind, itemId: item.id, internalCost, externalCharge: b.externalCharge ?? null, guestCharge: guestReady ? guest : undefined, effectiveFrom: from ?? undefined } });
    return json({ ok: true });
  }
  const before = await one<any>(env, 'SELECT internal_cost, external_charge FROM unit_cleaning_prices WHERE unit_id = ? AND kind = ?', b.unitId, b.kind);
  const internalCost: number | null = keepPay ? before?.internal_cost ?? null : b.internalCost ?? null;
  if (internalCost == null && b.externalCharge == null) {
    await run(env, 'DELETE FROM unit_cleaning_prices WHERE unit_id = ? AND kind = ?', b.unitId, b.kind);
  } else {
    await run(env, `INSERT INTO unit_cleaning_prices (unit_id, kind, internal_cost, external_charge, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (unit_id, kind) DO UPDATE SET internal_cost = excluded.internal_cost, external_charge = excluded.external_charge, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      b.unitId, b.kind, internalCost, b.externalCharge ?? null, nowIso(), session.userId);
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'cleaning.unit_price', entityTable: 'units', entityId: b.unitId,
    before: before ? { kind: b.kind, internalCost: before.internal_cost, externalCharge: before.external_charge } : { kind: b.kind },
    after: { kind: b.kind, internalCost, externalCharge: b.externalCharge ?? null } });
  return json({ ok: true });
};

/** DELETE /api/housekeeping/unit-prices?unitId=&itemId=&effectiveFrom= — cancel a price still to come. One already in
 *  force stays: jobs may have been priced from it. Needs Set cleaning prices, or Full on Maintenance. */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!maySetServicePrices(session)) return fail('FORBIDDEN', 'Setting prices is not in your access.', 403);
  if (!(await hasDatedUnitPrices(env))) return fail('NOT_CONFIGURED', 'Dated unit prices need a system update from IT.', 501);
  const q = new URL(request.url).searchParams;
  const unitId = q.get('unitId') ?? '', itemId = q.get('itemId') ?? '', from = q.get('effectiveFrom') ?? '';
  if (!isDayStr(from) || from <= mytToday()) return fail('VALIDATION', 'That price is already in force, so it cannot be cancelled.', 422);
  const was = await one<any>(env, 'SELECT internal_cost, owner_price FROM unit_service_prices WHERE unit_id = ? AND item_id = ? AND effective_from = ?', unitId, itemId, from);
  if (!was) return fail('NOT_FOUND', 'That scheduled price is already gone.', 404);
  // Cancelling removes the row's pay too: one that changes the pay is for someone with the Cleaner pay grant.
  if (!maySeeCleanerPay(session)) {
    const item = await one<{ domain: string }>(env, 'SELECT domain FROM service_items WHERE id = ?', itemId);
    const earlier = await one<{ internal_cost: number | null }>(env, 'SELECT internal_cost FROM unit_service_prices WHERE unit_id = ? AND item_id = ? AND effective_from < ? ORDER BY effective_from DESC LIMIT 1', unitId, itemId, from);
    if (isPayHidden(session, item?.domain ?? 'cleaning') && (was.internal_cost ?? null) !== (earlier?.internal_cost ?? null)) {
      return fail('FORBIDDEN', 'This scheduled change also sets cleaner pay. Ask someone with Cleaner pay access to cancel it.', 403);
    }
  }
  await run(env, 'DELETE FROM unit_service_prices WHERE unit_id = ? AND item_id = ? AND effective_from = ?', unitId, itemId, from);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'cleaning.unit_price_cancel', entityTable: 'units', entityId: unitId,
    before: { itemId, effectiveFrom: from, internalCost: was.internal_cost, externalCharge: was.owner_price } });
  return json({ ok: true });
};

/** The charges for every job up to today (PUT with no day) by someone who may not set cleaner pay: each dated row takes
 *  them and keeps its own pay, so none is removed. A first row carries no pay: the list's applies, as before it. */
async function chargeKeepingPay(env: Env, userId: string, c: { unitId: string; itemId: string; today: string; guestReady: boolean; owner: number | null; guest: number | null }) {
  const charges = [c.owner, ...(c.guestReady ? [c.guest] : [])];
  await transaction(env, async tx => {
    await run(tx, `UPDATE unit_service_prices SET owner_price = ?, ${c.guestReady ? 'guest_price = ?, ' : ''}updated_at = ?, updated_by = ? WHERE unit_id = ? AND item_id = ? AND effective_from <= ?`,
      ...charges, nowIso(), userId, c.unitId, c.itemId, c.today);
    if (charges.every(v => v == null)) return;
    await run(tx, `INSERT INTO unit_service_prices (unit_id, item_id, effective_from, owner_price, ${c.guestReady ? 'guest_price, ' : ''}updated_at, updated_by)
      VALUES (?, ?, ?, ?, ${c.guestReady ? '?, ' : ''}?, ?) ON CONFLICT (unit_id, item_id, effective_from) DO NOTHING`, c.unitId, c.itemId, FROM_THE_START, ...charges, nowIso(), userId);
  });
}

/** Thrown to undo the work of priceFromBegunDay's transaction: a preview, or a change a locked month refuses. */
class Undo extends Error {
  readonly preview: RepricePreview;
  constructor(preview: RepricePreview) { super('undo'); this.preview = preview; }
}

/** A clean type's own figures from a day that has begun (PUT above): written as a row dated that day, the unit's own rows
 *  dated after it up to today removed (the figures run from that day; rows still to come stay), then the cleans already
 *  charged from that day repriced (functions/_lib/cleanReprice.ts). All in one transaction, worked out on the prices as
 *  they are once written: a preview, or a month whose Cleaning is locked, undoes it. With `keepPay` the later rows are
 *  not removed: they take the new charges and keep their own cleaner pay. */
async function priceFromBegunDay(env: Env, session: { userId: string; fullName: string }, c: {
  unitId: string; kind: string; itemId: string; from: string; today: string; guestReady: boolean; keepPay: boolean; dryRun: boolean;
  figures: { externalCharge: number | null; internalCost: number | null; guest: number | null };
  before: Record<string, unknown>;
}): Promise<Response> {
  const book = await serviceBook(env, []);
  // The clean types this item prices (each type has its own item; serviceBook.itemForKind).
  const kinds = PRICE_KINDS.filter(k => book.itemForKind(k)?.id === c.itemId);
  try {
    const preview = await transaction(env, async tx => {
      await run(tx, `INSERT INTO unit_service_prices (unit_id, item_id, effective_from, owner_price, internal_cost, ${c.guestReady ? 'guest_price, ' : ''}updated_at, updated_by)
        VALUES (?, ?, ?, ?, ?, ${c.guestReady ? '?, ' : ''}?, ?)
        ON CONFLICT (unit_id, item_id, effective_from) DO UPDATE SET owner_price = excluded.owner_price, internal_cost = excluded.internal_cost,
          ${c.guestReady ? 'guest_price = excluded.guest_price, ' : ''}updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        c.unitId, c.itemId, c.from, c.figures.externalCharge, c.figures.internalCost, ...(c.guestReady ? [c.figures.guest] : []), nowIso(), session.userId);
      const later = 'WHERE unit_id = ? AND item_id = ? AND effective_from > ? AND effective_from <= ?';
      const replaced = c.keepPay
        ? await all<{ effective_from: string }>(tx, `UPDATE unit_service_prices SET owner_price = ?, ${c.guestReady ? 'guest_price = ?, ' : ''}updated_at = ?, updated_by = ? ${later}
          RETURNING effective_from`, c.figures.externalCharge, ...(c.guestReady ? [c.figures.guest] : []), nowIso(), session.userId, c.unitId, c.itemId, c.from, c.today)
        : await all<{ effective_from: string }>(tx, `DELETE FROM unit_service_prices ${later} RETURNING effective_from`, c.unitId, c.itemId, c.from, c.today);
      const plan = await repricePlan(tx, c.unitId, kinds, c.from);
      const out: RepricePreview = { effectiveFrom: c.from, ...plan, replaces: replaced.map(r => String(r.effective_from).slice(0, 10)).sort() };
      if (c.dryRun || plan.locked.length) throw new Undo(out);
      await applyReprice(tx, session, plan, c.from);
      await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'cleaning.unit_price', entityTable: 'units', entityId: c.unitId,
        before: { kind: c.kind, itemId: c.itemId, ...c.before },
        after: { kind: c.kind, itemId: c.itemId, internalCost: c.figures.internalCost, externalCharge: c.figures.externalCharge, guestCharge: c.guestReady ? c.figures.guest : undefined,
          effectiveFrom: c.from, repriced: plan.change.length, kept: plan.final.length, replaces: out.replaces.length ? out.replaces : undefined } });
      return out;
    });
    return json({ ok: true, ...preview });
  } catch (e) {
    if (!(e instanceof Undo)) throw e;
    if (c.dryRun) return json({ dryRun: true, ...e.preview });
    return fail('LOCKED', `${repriceSummary(e.preview).blocked} Nothing was changed.`, 409);
  }
}
