import { type Env, all } from './db';
import { loadInputs, withYearToDate, computeMonth, statementSettings, hasActivity, letByMonth, GRR_MONTHLY_FROM, type Query, type UnitMonth } from './ownerStatement';
import { unitCode } from './ownerReport';
import { asTrading, isTraded, reportGroupOf, nonRentalUnits, tenantRent, reportItems, isRentLine, rentLineText, secondListings } from './unitReport';
import { contractTypes } from './contractTypes';
import { monthEndExclusive } from './revenue';
import { companyLateFor, finalReadiness, monthSteps } from './ownerLocks';
import { unconfirmedRevenue } from './lockReadiness';
import { foldListings } from '../../src/lib/listingFold';
import {
  LOCK_FROM, STAGES, cleaningChecks, costStageOf, utilitiesChecks, o2Checks, notReadyText, monthLabel, type CostStage, type FinalUnit, type Stage,
} from './stageLocks';

const rmText = (sen: number) => `RM ${(sen / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const BILL: Record<string, string> = { electricity: 'Electricity', water: 'Water', internet: 'Internet', sewerage: 'Indah Water' };
const previousMonth = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`; };
const said = (d: string) => d.replace(/^O2:\s*/i, '').trim().toLowerCase();
const some = (items: string[], max = 4) => items.length > max ? `${items.slice(0, max).join('; ')}; and ${items.length - max} more` : items.join('; ');

const UTILITIES = new Set(['electricity', 'water', 'internet', 'sewerage']);


export async function ownerReportMonth(env: Env, month: string) {
  const q: Query = (sql, ...args) => all(env, sql, ...args);
  const lockable = month >= LOCK_FROM;
  const [settings, loaded, types, late, statements, revenue, nonRental, rentOf] = await Promise.all([
    statementSettings(q), loadInputs(q, `${month}-01`, monthEndExclusive(month)), contractTypes(env),
    companyLateFor(env, null, month, month),
    all<{ id: string; owner_id: string; state: string }>(env, 'SELECT id, owner_id, state FROM owner_statements WHERE period_start = ?', `${month}-01`),
    lockable ? unconfirmedRevenue(env, month) : Promise.resolve({ byUnit: new Map<string, number>(), files: 0 }),
    nonRentalUnits(env), tenantRent(env, [month]),
  ]);
  const rentOfUnit = (m: UnitMonth) => rentOf(m.unitId, m.terms.model, month);
  const rentHint = (m: UnitMonth): string | null => {
    const r = rentOfUnit(m);
    if (r.received?.length) return `Rent received ${rmText(r.amount)} (${r.received.length} ${r.received.length === 1 ? 'receipt' : 'receipts'}).`;
    return r.amount ? `Rent from the tenant ${rmText(r.amount)}, as the contract says.` : null;
  };
  const inputs = await withYearToDate(q, loaded, month, settings);
  const dated = computeMonth(month, inputs, settings, 'dated');
  const statementOf = new Map(statements.map(s => [s.owner_id, s]));
  const finalOf = new Map(statements.filter(s => s.state !== 'provisional').map(s => [s.owner_id, s.id]));
  const open = lockable
    ? computeMonth(month, { ...inputs, adjustments: inputs.adjustments.filter(a => !finalOf.has(a.owner_id) || a.statement_id === finalOf.get(a.owner_id)) },
      settings, 'open', ownerId => statementOf.get(ownerId)?.id ?? null)
    : dated;
  const months = lockable ? open : dated;
  const step = lockable ? await monthSteps(env, month, { inputs, dated, open }) : null;
  const ready = step ? await finalReadiness(env, month, undefined, step) : new Map<string, FinalUnit[]>();
  const onStep = new Map<string, Set<Stage>>();
  if (step) for (const s of STAGES) for (const id of step.steps[s]) onStep.set(id, (onStep.get(id) ?? new Set()).add(s));
  const start = `${month}-01`, endEx = monthEndExclusive(month);
  const monthEnd = new Date(Date.parse(`${endEx}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
  const prev = previousMonth(month);
  const before = new Set(inputs.adjustments.filter(a => a.occurred_on.slice(0, 7) === prev).map(a => `${a.owner_id}|${a.unit_id ?? ''}|${Number(a.amount)}|${said(a.description)}`));
  const dayOf = (d: string) => `${Number(d.slice(8, 10))} ${monthLabel(d.slice(0, 7)).slice(0, 3)}`;
  const hintsFor = (m: UnitMonth, f: UnitMonth = m): Partial<Record<Stage, string>> => {
    const total = (cs: { amount: number }[]) => cs.reduce((n, c) => n + Number(c.amount), 0);
    const stays = m.lines.filter(l => l.type === 'gross' && l.category === 'hospitality').length;
    const checkouts = inputs.stays.filter(s => s.unit_id === m.unitId && s.check_out >= start && s.check_out < endEx).length;
    const toConfirm = revenue.byUnit.get(m.unitId) ?? 0;
    const cleans = f.stageCosts.cleaning, bills = f.stageCosts.utilities, other = f.stageCosts.additional;
    const o2 = m.lines.filter(l => l.type === 'adjustment' && (l.category === 'owner_credit' || l.category === 'owner_charge'));
    const same = (unitId: string, l: { amount: number; description: string }) => before.has(`${m.ownerId}|${unitId}|${l.amount}|${said(l.description)}`);
    const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' ');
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
  const leased = inputs.units.filter(u => months.some(m => m.unitId === u.id && isTraded(m.terms.model)));
  const trading = new Map(leased.length
    ? computeMonth(month, { ...inputs, units: leased.map(asTrading), adjustments: [] }, settings, 'dated').map(t => [t.unitId, t])
    : []);
  const figuresOf = (m: UnitMonth) => (isTraded(m.terms.model) ? trading.get(m.unitId) ?? m : m);
  const rentInOf = (m: UnitMonth) => rentOfUnit(m).amount;
  const active = (m: UnitMonth) => hasActivity(figuresOf(m)) || !!rentInOf(m) || m.adjustmentIds.length > 0 || late.has(`${m.unitId}|${month}`);
  const parentOf = await secondListings(env, inputs.units);
  const leadOfListed = new Set(months.filter(m => parentOf.has(m.unitId) && active(m)).map(m => parentOf.get(m.unitId)!));

  const rows = months.flatMap(m => {
    if (!active(m) && !leadOfListed.has(m.unitId)) return [];
    const f = figuresOf(m), rentIn = rentInOf(m), lateOf = late.get(`${m.unitId}|${month}`);
    const u = unitOf.get(m.unitId)!;
    const { group, code } = reportGroupOf(types, u, m, month, nonRental);
    const none = group === 'NONE';
    const share = f.terms.basis === 'share' && !letByMonth(f.terms) && !none;
    const sum = (pick: (category: string) => boolean) => f.deductionGroups.filter(g => pick(g.category)).reduce((n, g) => n + g.amount, 0);
    const locks = step?.locks.get(m.unitId) ?? {};
    return [{
      unitId: m.unitId, ownerId: m.ownerId,
      code: unitCode(u.property_name, u.unit_number), building: u.property_name, ownerName: u.owner_name,
      group, contractCode: code,
      // No contract: the company's part is not claimed until the contract is added, so it reads 0 (the owner's for now).
      contract: share || none ? 'PS' as const : 'LT' as const, revenue: f.gross + rentIn,
      rentIn,
      cleaning: sum(c => c.startsWith('cleaning')), utilities: sum(c => UTILITIES.has(c)),
      electricity: sum(c => c === 'electricity'), water: sum(c => c === 'water'), internet: sum(c => c === 'internet'), sewerage: sum(c => c === 'sewerage'),
      additional: sum(c => c === 'additional'), misc: sum(c => c === 'misc'),
      ownerPct: none ? 100 : share ? f.terms.ownerPct ?? 0 : 0,
      operatorRounds: share && f.terms.model === 'management_yearly_guarantee' && month >= GRR_MONTHLY_FROM,
      agentPct: share ? Number(f.terms.agentPct ?? 0) : 0, ...(m.managed?.agent ? { agentSen: m.managed.agent } : {}),
      steps: STAGES.filter(s => onStep.get(m.unitId)?.has(s)),
      locks: Object.fromEntries(Object.entries(locks).map(([s, l]) => [s, { by: l!.locked_by_name, at: l!.locked_at }])),
      toConfirm: revenue.byUnit.get(m.unitId) ?? 0,
      hints: lockable ? hintsFor(m, f) : {},
      ltGrr: none ? 0 : letByMonth(m.terms) ? m.payoutBeforeAdjustments : !share ? f.fixedRent : f.terms.model === 'management_guarantee' ? f.guarantee : 0,
      topUp: share && f.terms.model === 'management_yearly_guarantee' ? m.topUp : 0,
      grrTracker: share && m.yearly?.cumulative != null && m.yearly.lastTotal != null ? { earned: m.yearly.cumulative, before: m.yearly.lastTotal, from: m.yearly.yearFrom } : null,
      o2: m.adjustmentsTotal, nights: m.managed ? 0 : f.nights, days: m.managed ? 0 : f.days,
      late: lateOf?.amount ?? 0, lateItems: lateOf?.items ?? [],
      items: reportItems(f, m, rentIn, settings.miscMonthly, rentOfUnit(m).received),
    }];
  });
  const shown = foldListings(rows, parentOf);
  return { shown, statements, ready, lockable, months, figuresOf, inputs, step, revenue };
}
