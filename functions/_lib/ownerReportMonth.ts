// The Unit report's month, worked out in one place (moved here unchanged from functions/api/portfolio/owner-report.ts,
// 18 Dec 2026) so the Profit and loss · Rental page reads the very same rows (functions/api/supply-chain/pnl-rental-split.ts).
// What each figure means: functions/api/portfolio/owner-report.ts and src/lib/ownerOverall.ts.
import { type Env, all } from './db';
import { loadInputs, withYearToDate, computeMonth, statementSettings, hasActivity, letByMonth, GRR_MONTHLY_FROM, type Query, type UnitMonth } from './ownerStatement';
import { unitCode } from './ownerReport';
import { asTrading, baseBelowZero, isTraded, reportGroupOf, nonRentalUnits, tenantRent, reportItems, isRentLine, rentLineText, secondListings } from './unitReport';
import { finalCarry, withCarry } from './carryOver';
import { contractTypes } from './contractTypes';
import { monthEndExclusive } from './revenue';
import { companyLateFor, finalReadiness, monthSteps } from './ownerLocks';
import { unconfirmedRevenue } from './lockReadiness';
import { foldListings } from '../../src/lib/listingFold';
import { isCarryLine, isO2Line } from '../../src/lib/carryOver';
import {
  LOCK_FROM, STAGES, cleaningChecks, costStageOf, utilitiesChecks, o2Checks, notReadyText, monthLabel, type CostStage, type FinalUnit, type Stage,
} from './stageLocks';

const rmText = (sen: number) => `RM ${(sen / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const BILL: Record<string, string> = { electricity: 'Electricity', water: 'Water', internet: 'Internet', sewerage: 'Indah Water' };
const previousMonth = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`; };
/** An owner adjustment's description as the statement prints it, for comparing two months. */
const said = (d: string) => d.replace(/^O2:\s*/i, '').trim().toLowerCase();
/** A list in a hint: the first few, then how many more. */
const some = (items: string[], max = 4) => items.length > max ? `${items.slice(0, max).join('; ')}; and ${items.length - max} more` : items.join('; ');

const UTILITIES = new Set(['electricity', 'water', 'internet', 'sewerage']);


/** Every unit row of the Unit report for one month (listings folded), and what the report needs beside them. `figuresOf`:
 *  the month a unit's row takes its income and costs from (a traded unit's trading run, else its statement's). */
export async function ownerReportMonth(env: Env, month: string) {
  const q: Query = (sql, ...args) => all(env, sql, ...args);
  const lockable = month >= LOCK_FROM;
  const [settings, loaded, types, late, statements, revenue, nonRental, rentOf, finals] = await Promise.all([
    statementSettings(q), loadInputs(q, `${month}-01`, monthEndExclusive(month)), contractTypes(env),
    // The company's share of late changes to an earlier, locked month that counts this month (part 2b, choice A).
    companyLateFor(env, null, month, month),
    all<{ id: string; owner_id: string; state: string }>(env, 'SELECT id, owner_id, state FROM owner_statements WHERE period_start = ?', `${month}-01`),
    // Revenue waits while the month's Airbnb reservations are still to confirm (Unit report locks, spec goal 4).
    lockable ? unconfirmedRevenue(env, month) : Promise.resolve({ byUnit: new Map<string, number>(), files: 0 }),
    nonRentalUnits(env), tenantRent(env, [month]), finalCarry(q, month, month),
  ]);
  // The rent from a unit's tenants, part of its revenue: a rent to rent's from its contract (owner, 19 Nov 2026), a
  // long-term let's as the books have received it (chew, 22 Dec 2026: "A 实际收到的钱").
  const rentOfUnit = (m: UnitMonth) => rentOf(m.unitId, m.terms.model, month);
  /** The rent from the tenants in a unit's Revenue, for the hover: a long-term let's receipts, a rent to rent's contract. */
  const rentHint = (m: UnitMonth): string | null => {
    const r = rentOfUnit(m);
    if (r.received?.length) return `Rent received ${rmText(r.amount)} (${r.received.length} ${r.received.length === 1 ? 'receipt' : 'receipts'}).`;
    return r.amount ? `Rent from the tenant ${rmText(r.amount)}, as the contract says.` : null;
  };
  const inputs = await withYearToDate(q, loaded, month, settings);
  const dated = computeMonth(month, inputs, settings, 'dated');
  // From October 2026 the report shows O2 as the owner's statement takes it, the set the O2 lock keeps (builder check
  // answers, 13 Nov 2026): before final, the open owner adjustments up to the month's end that no other statement holds;
  // once final, the ones on that statement. Earlier months read adjustments by their dates, as before.
  const statementOf = new Map(statements.map(s => [s.owner_id, s]));
  const finalOf = new Map(statements.filter(s => s.state !== 'provisional').map(s => [s.owner_id, s.id]));
  const open = lockable
    ? computeMonth(month, { ...inputs, adjustments: inputs.adjustments.filter(a => !finalOf.has(a.owner_id) || a.statement_id === finalOf.get(a.owner_id)) },
      settings, 'open', ownerId => statementOf.get(ownerId)?.id ?? null)
    : dated;
  // A unit's second listing is folded into its main listing's row (src/lib/listingFold.ts), so the main listing is on the
  // report whenever its second listing is.
  const parentOf = await secondListings(env, inputs.units);
  // No unit is paid less than nothing: what one is short is moved on in O2, as its statement does (carryOver.ts).
  const months = withCarry(month, lockable ? open : dated, { units: inputs.units, mainOf: parentOf, finals });
  // Each unit's categories and locks, and each owner's readiness for Make final (part 3), from the month worked out here.
  const step = lockable ? await monthSteps(env, month, { inputs, dated, open }) : null;
  const ready = step ? await finalReadiness(env, month, undefined, step) : new Map<string, FinalUnit[]>();
  const onStep = new Map<string, Set<Stage>>();
  if (step) for (const s of STAGES) for (const id of step.steps[s]) onStep.set(id, (onStep.get(id) ?? new Set()).add(s));
  // For the hints: check-outs in the month, and last month's owner adjustments (a repeat may be a mistake).
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  const monthEnd = new Date(Date.parse(`${endEx}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const prev = previousMonth(month);
  const before = new Set(inputs.adjustments.filter(a => a.occurred_on.slice(0, 7) === prev).map(a => `${a.owner_id}|${a.unit_id ?? ''}|${Number(a.amount)}|${said(a.description)}`));
  const dayOf = (d: string) => `${Number(d.slice(8, 10))} ${monthLabel(d.slice(0, 7)).slice(0, 3)}`;
  /** What is in each lockable amount of a unit's month, in a sentence or two (the hover on the Unit report). `f`: the
   *  figures its row shows (figuresOf), whose costs the hover lists: a long-term let's are the company's, so its statement
   *  `m` has none and the hover said "No cleaning charged." beside the cleaning its row shows. */
  const hintsFor = (m: UnitMonth, f: UnitMonth = m): Partial<Record<Stage, string>> => {
    const total = (cs: { amount: number }[]) => cs.reduce((n, c) => n + Number(c.amount), 0);
    const stays = m.lines.filter(l => l.type === 'gross' && l.category === 'hospitality').length;
    const checkouts = inputs.stays.filter(s => s.unit_id === m.unitId && s.check_out >= start && s.check_out < endEx).length;
    const toConfirm = revenue.byUnit.get(m.unitId) ?? 0;
    const cleans = f.stageCosts.cleaning, bills = f.stageCosts.utilities, other = f.stageCosts.additional;
    // What was moved on comes first: it is what explains the amount.
    const o2 = m.lines.filter(isO2Line).sort((a, b) => Number(isCarryLine(b)) - Number(isCarryLine(a)));
    const same = (unitId: string, l: { amount: number; description: string }) => before.has(`${m.ownerId}|${unitId}|${l.amount}|${said(l.description)}`);
    const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' ');
    // A managed unit let by the month: its income is the rent (or our fee on it), and the costs its statement leaves off
    // are named, so a bill that is on the unit but not on the report is not looked for.
    const rentLine = m.managed && m.lines.find(isRentLine);
    const leftOff = (stage: CostStage) => {
      const costs = (m.managed?.leftOff ?? []).filter(c => costStageOf(c.category, c.description) === stage);
      const names = costs.map(c => `${BILL[c.category] ?? (stage === 'utilities' ? 'Indah Water' : c.description || c.category)} ${rmText(c.amount)}`);
      return costs.length > 0 && `Not deducted, as the ${m.terms.rentBy === 'owner' ? 'owner collects the rent' : 'tenant pays'}: ${some(names)}.`;
    };
    return {
      income: join(m.managed ? (rentLine ? `${rentLineText(rentLine)}: ${rmText(rentLine.amount)}.` : 'No rent this month.') : `${stays} ${stays === 1 ? 'reservation' : 'reservations'}, ${m.nights} ${m.nights === 1 ? 'night' : 'nights'}.`,
        rentHint(m), notReadyText(toConfirm), m.warnings[0]),
      cleaning: join(cleans.length ? `${cleans.length} ${cleans.length === 1 ? 'clean' : 'cleans'}, ${rmText(total(cleans))}.` : 'No cleaning charged.', leftOff('cleaning'),
        ...cleaningChecks({ checkouts, cleaning: total(cleans) }).map(c => `${c}.`)),
      utilities: join(bills.length ? `${some(bills.map(c => `${BILL[c.category] ?? 'Indah Water'} ${rmText(c.amount)}`))}.`
        : m.terms.rentBy === 'owner' ? 'The owner collects the rent and pays the bills, so none are deducted.'
        : 'No bills yet. They can still be locked: a bill that comes late goes to the next month.', m.terms.rentBy === 'company' && leftOff('utilities'),
        ...utilitiesChecks({ utilities: total(bills), contractEnd: m.terms.activeTo, monthEnd }).map(c => `${c}.`)),
      additional: join(other.length ? `${some(other.map(c => `${c.description || c.category} ${rmText(c.amount)}`))}.` : 'Nothing this month.', leftOff('additional')),
      misc: m.miscCharge.amount ? `RM ${(settings.miscMonthly / 100).toFixed(2)} at ${(m.miscCharge.occupancy * 100).toFixed(2)}% occupancy.`
        : m.terms.miscCharges ? 'No nights this month, so no misc charge.' : 'No misc charge on this contract.',
      o2: join(o2.length ? `${some(o2.map(l => `${l.description} ${rmText(l.amount)} (${dayOf(l.occurredOn)})`))}.` : 'Nothing this month.',
        ...o2Checks({ held: step?.held.get(m.unitId) ?? 0, repeats: o2.filter(l => same(m.unitId, l) || same('', l)).length, prevMonth: monthLabel(prev).split(' ')[0] }).map(c => `${c}.`)),
    };
  };
  const unitOf = new Map(inputs.units.map(u => [u.id, u]));
  // Owner credits and charges stay where the statement puts them (O2 below), so the trading run takes none.
  const leased = inputs.units.filter(u => months.some(m => m.unitId === u.id && isTraded(m.terms.model)));
  const trading = new Map(leased.length
    ? computeMonth(month, { ...inputs, units: leased.map(asTrading), adjustments: [] }, settings, 'dated').map(t => [t.unitId, t])
    : []);
  const figuresOf = (m: UnitMonth) => (isTraded(m.terms.model) ? trading.get(m.unitId) ?? m : m);
  // A rent to rent and a long-term let earn their tenants' rent as well as any stays (rentOfUnit above).
  const rentInOf = (m: UnitMonth) => rentOfUnit(m).amount;
  const active = (m: UnitMonth) => hasActivity(figuresOf(m)) || !!rentInOf(m) || m.adjustmentIds.length > 0 || late.has(`${m.unitId}|${month}`);
  const leadOfListed = new Set(months.filter(m => parentOf.has(m.unitId) && active(m)).map(m => parentOf.get(m.unitId)!));

  const rows = months.flatMap(m => {
    if (!active(m) && !leadOfListed.has(m.unitId)) return [];
    const f = figuresOf(m), rentIn = rentInOf(m), lateOf = late.get(`${m.unitId}|${month}`);
    const u = unitOf.get(m.unitId)!;
    // A showroom or warehouse is the company's own use: listed on its own, as Own use (reportGroupOf).
    const { group, code } = reportGroupOf(types, u, m, month, nonRental);
    const none = group === 'NONE';
    // A managed unit let by the month reads like a fixed rent (LT): the owner base is what its statement pays of the rent,
    // and what is left is our fee.
    const share = f.terms.basis === 'share' && !letByMonth(f.terms) && !none;
    const sum = (pick: (category: string) => boolean) => f.deductionGroups.filter(g => pick(g.category)).reduce((n, g) => n + g.amount, 0);
    const locks = step?.locks.get(m.unitId) ?? {};
    return [{
      unitId: m.unitId, ownerId: m.ownerId, // The workbook's code (SKYLINE-C2701): the unit's own code field holds only its number (C27-01).
      code: unitCode(u.property_name, u.unit_number), building: u.property_name, ownerName: u.owner_name,
      group, contractCode: code,
      // No contract: the company's part is not claimed until the contract is added, so it reads 0 (the owner's for now).
      contract: share || none ? 'PS' as const : 'LT' as const, revenue: f.gross + rentIn,
      // Of the revenue, the rent from the tenants (a rent to rent's, a long-term let's), apart from any stays.
      rentIn,
      cleaning: sum(c => c.startsWith('cleaning')), utilities: sum(c => UTILITIES.has(c)),
      electricity: sum(c => c === 'electricity'), water: sum(c => c === 'water'), internet: sum(c => c === 'internet'), sewerage: sum(c => c === 'sewerage'),
      additional: sum(c => c === 'additional'), misc: sum(c => c === 'misc'),
      ownerPct: none ? 100 : share ? f.terms.ownerPct ?? 0 : 0,
      // PS YGRR from November 2026 rounds the operator's share, as its statement does, so O1 is the statement's share to the sen.
      operatorRounds: share && f.terms.model === 'management_yearly_guarantee' && month >= GRR_MONTHLY_FROM,
      // The agent's part of the operator's share (Agent = GP x agent %, part 3); a long-term let or fixed rent has none.
      // On a managed unit let by the month it is a % of the rent (agentSen).
      agentPct: share ? Number(f.terms.agentPct ?? 0) : 0, ...(m.managed?.agent ? { agentSen: m.managed.agent } : {}),
      // Unit report locks (13 Nov 2026): the categories that list the unit, who locked each and when, its Airbnb
      // reservations still to confirm (Revenue waits for them), and what is in each amount, shown when pointing at it.
      steps: STAGES.filter(s => onStep.get(m.unitId)?.has(s)),
      locks: Object.fromEntries(Object.entries(locks).map(([s, l]) => [s, { by: l!.locked_by_name, at: l!.locked_at }])),
      toConfirm: revenue.byUnit.get(m.unitId) ?? 0,
      hints: lockable ? hintsFor(m, f) : {},
      // A long-term let's owner base is the rent its statement pays (by the tenancy's days, as locked), a managed unit's the
      // rent less the owner's costs and our fee; a master lease's, the fixed rent.
      ltGrr: none ? 0 : letByMonth(m.terms) ? m.payoutBeforeAdjustments : !share ? f.fixedRent : f.terms.model === 'management_guarantee' ? f.guarantee : 0,
      ...baseBelowZero(month, m),
      // A yearly guarantee (PS YGRR): the top-up its tracker pays this month, in its own Top-up column, so Owner payout (and
      // the bulk payment file) is the statement's (finance, 10 Dec 2026). SKYLINE-A3901 Nov 2026: earned Jun to Nov 17,463.33
      // less received before 14,363.33 = 3,100.00; share 2,174.97, so top-up 925.03 and payout 3,100.00. A pair's lead carries it.
      topUp: share && f.terms.model === 'management_yearly_guarantee' ? m.topUp : 0,
      grrTracker: share && m.yearly?.cumulative != null && m.yearly.lastTotal != null ? { earned: m.yearly.cumulative, before: m.yearly.lastTotal, from: m.yearly.yearFrom } : null,
      // A tenancy is let by the month, not by the night, so it stays out of occupancy. The statement's nights leave out
      // owner stays and HostPlatform free stays (both owner_stay), so occupancy matches the misc charge (owner, 4 Nov 2026).
      o2: m.adjustmentsTotal, nights: m.managed ? 0 : f.nights, days: m.managed ? 0 : f.days,
      late: lateOf?.amount ?? 0, lateItems: lateOf?.items ?? [],
      // What is in each amount, for the drawer (chew, 3 Dec 2026): each list adds up to its amount above.
      items: reportItems(f, m, rentIn, settings.miscMonthly, rentOfUnit(m).received),
    }];
  });
  // One unit under two listings is one row: its occupancy and owner payout are the unit's (chew, 10 Dec 2026).
  const shown = foldListings(rows, parentOf);
  return { shown, statements, ready, lockable, months, figuresOf, inputs, step, revenue };
}
