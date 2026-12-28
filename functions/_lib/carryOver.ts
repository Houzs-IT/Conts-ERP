/** No unit on an owner's final statement is paid less than nothing (chew, 21 Dec 2026: "不应该有负数的"): the rule of
 *  src/lib/carryOver.ts on the months the statements are made from.
 *
 *  A draft works its lines out every time it is made (withCarry), so nothing is written for it, and the Unit report shows
 *  the same before anything is final. Making a statement final writes the other half, a charge on the unit's next open month
 *  (carryOn); made final again after Unlock final, that charge follows. */
import { type Env, all, nowIso, run } from './db';
import { auditMany, type AuditEntry } from './history';
import { closedMonthsFor } from './ownerLocks';
import { computeMonth, hasActivity, loadInputs, withYearToDate, type Line, type Query, type UnitMonth, type UnitRow } from './ownerStatement';
import { isPlaceholderOwner } from './placeholderOwner';
import { daysInMonth, monthEndExclusive } from './revenue';
import { monthLabel, openMonthAfter } from './stageLocks';
import { isRented, leaseRents, secondListings } from './unitReport';
import { CARRY_FROM, carriedFromText, carriedText, carryRef, otherUnitText, planCarry, settleShort, type Payee } from '../../src/lib/carryOver';

const key = (month: string, ownerId: string) => `${month}|${ownerId}`;

/** The lines of the rule on the final statements of these months, by month and owner. An owner whose statement is final has
 *  an entry, with no lines when none of the units was short (or it was made final before the rule). */
export async function finalCarry(q: Query, from: string, to: string): Promise<Map<string, Line[]>> {
  const out = new Map<string, Line[]>();
  if (to < CARRY_FROM) return out;
  const rows = await q<{ owner_id: string; month: string; unit_id: string | null; category: string; description: string; occurred_on: string; amount: number | string }>(`
    SELECT s.owner_id, substr(s.period_start, 1, 7) AS month, l.unit_id, l.category, l.description, l.occurred_on, l.amount
    FROM owner_statements s LEFT JOIN statement_lines l ON l.statement_id = s.id AND l.line_type = 'adjustment' AND l.category IN ('carried', 'other_unit')
    WHERE s.state IN ('finalised', 'sent', 'paid') AND s.period_start >= ? AND s.period_start <= ? ORDER BY s.id, l.sort_order`, `${from > CARRY_FROM ? from : CARRY_FROM}-01`, `${to}-01`);
  for (const r of rows) {
    const lines = out.get(key(r.month, r.owner_id)) ?? [];
    if (r.unit_id) lines.push({ type: 'adjustment', category: r.category, description: r.description, occurredOn: r.occurred_on, amount: Number(r.amount), quantity: null, unitId: r.unit_id });
    out.set(key(r.month, r.owner_id), lines);
  }
  return out;
}

/** The month's units with the rule's lines on them. `units`: the units they are of; `mainOf`: a second listing's main one,
 *  which it counts with when the owner has both on the statement (as the books take them: ownerLedger.ts); `finals`:
 *  finalCarry, for a page that reads final statements too: those keep the lines they were made with. */
export function withCarry(month: string, months: readonly UnitMonth[], f: { units: readonly UnitRow[]; mainOf: ReadonlyMap<string, string>; finals?: ReadonlyMap<string, readonly Line[]> }): UnitMonth[] {
  if (month < CARRY_FROM) return [...months];
  // A rent to rent's rent is paid with the others but is not on its statement, so it is counted here and lends nothing.
  const rents = leaseRents(f.units, month);
  // A unit still waiting for its owner's name has no statement, and shares its stand-in owner with strangers' units.
  const nobodys = new Set(f.units.filter(u => isPlaceholderOwner(u.owner_name)).map(u => u.id));
  const on = months.filter(m => hasActivity(m) && !nobodys.has(m.unitId)), monthOf = new Map(on.map(m => [m.unitId, m]));
  const leadOf = (m: UnitMonth): string => {
    const main = monthOf.get(f.mainOf.get(m.unitId) ?? '');
    return main && main.ownerId === m.ownerId && isRented(main.terms.model) === isRented(m.terms.model) ? main.unitId : m.unitId;
  };
  const owners = new Map<string, Map<string, Payee>>(), added = new Map<string, Line[]>();
  const add = (l: Line) => added.set(l.unitId, [...(added.get(l.unitId) ?? []), l]);
  for (const m of on) {
    if (f.finals?.has(key(month, m.ownerId))) continue;
    const payees = owners.get(m.ownerId) ?? new Map<string, Payee>(), unitId = leadOf(m), so = payees.get(unitId);
    payees.set(unitId, { unitId, pay: (so?.pay ?? 0) + m.netPayout + (rents.get(m.unitId) ?? 0), lends: (so?.lends ?? true) && !rents.has(m.unitId) });
    owners.set(m.ownerId, payees);
  }
  for (const ownerId of new Set(months.map(m => m.ownerId))) for (const l of f.finals?.get(key(month, ownerId)) ?? []) add(l);

  const names = new Map(f.units.map(u => [u.id, `${u.property_name} ${u.unit_number}`]));
  const line = (unitId: string, category: string, amount: number, description: string): Line =>
    ({ type: 'adjustment', category, description, occurredOn: `${month}-${daysInMonth(month)}`, amount, quantity: null, unitId });
  for (const payees of owners.values()) for (const { unitId, amount, from } of settleShort([...payees.values()])) {
    if (from === null) { add(line(unitId, 'carried', amount, carriedText(null))); continue; }
    add(line(unitId, 'other_unit', amount, otherUnitText(names.get(from) ?? from, 'short')));
    add(line(from, 'other_unit', -amount, otherUnitText(names.get(unitId) ?? unitId, 'pays')));
  }
  return months.map(m => {
    const lines = added.get(m.unitId);
    if (!lines) return m;
    const sum = lines.reduce((n, l) => n + l.amount, 0);
    return { ...m, lines: [...m.lines, ...lines], adjustmentsTotal: m.adjustmentsTotal + sum, netPayout: m.netPayout + sum };
  });
}

/** One unit's month with the rule's lines, for a page that shows a unit alone (its other figures by date): the rule looks at
 *  all the owner's units, so they are read too when there are others and the statement is not final yet. */
export async function unitWithCarry(env: Env, q: Query, m: UnitMonth, unit: UnitRow, settings: { defaultFeePct: number; miscMonthly: number }): Promise<UnitMonth> {
  const { month, ownerId } = m;
  if (month < CARRY_FROM) return m;
  const [finals, others] = await Promise.all([
    finalCarry(q, month, month), q<{ id: string }>('SELECT id FROM units WHERE owner_id = ? AND id <> ? LIMIT 1', ownerId, unit.id),
  ]);
  let months = [m], units = [unit], mainOf = new Map<string, string>();
  if (others.length && !finals.has(key(month, ownerId)) && !isPlaceholderOwner(unit.owner_name)) {
    const inputs = await withYearToDate(q, await loadInputs(q, `${month}-01`, monthEndExclusive(month), { ownerIds: [ownerId] }), month, settings);
    months = computeMonth(month, inputs, settings, 'dated');
    units = inputs.units;
    mainOf = await secondListings(env, units);
  }
  return withCarry(month, months, { units, mainOf, finals }).find(x => x.unitId === m.unitId) ?? m;
}

/** Statements just made final, in the same transaction and under the late update's lock: what each unit was short becomes one
 *  owner charge on its next open month (not final for the owner, O2 not locked), and the statement's own line names that
 *  month. What an earlier Make final of the month wrote counts, so the same shortfall is never charged twice; a charge
 *  finance has put on hold stays on hold, and one settled another way stays settled. */
export async function carryOn(tx: Env, by: { userId: string; fullName: string }, statementIds: readonly string[]): Promise<void> {
  const list = JSON.stringify(statementIds), IN = 'IN (SELECT jsonb_array_elements_text(?::text::jsonb))';
  const statements = await all<{ id: string; owner_id: string; month: string }>(tx,
    `SELECT id, owner_id, substr(period_start, 1, 7) AS month FROM owner_statements WHERE id ${IN} AND period_start >= ?`, list, `${CARRY_FROM}-01`);
  if (!statements.length) return;
  const [short, written] = await Promise.all([
    all<{ statement_id: string; unit_id: string; amount: number }>(tx, `
      SELECT statement_id, unit_id, sum(amount)::int AS amount FROM statement_lines
      WHERE statement_id ${IN} AND line_type = 'adjustment' AND category = 'carried' AND unit_id IS NOT NULL GROUP BY 1, 2`, list),
    all<{ statement_id: string; id: string; unit_id: string; amount: number; state: string; month: string; movable: boolean }>(tx, `
      SELECT st.id AS statement_id, a.id, a.unit_id, a.amount, a.state, substr(a.occurred_on, 1, 7) AS month,
             (a.state IN ('open', 'held') AND (a.statement_id IS NULL OR s.state = 'provisional')
               AND NOT EXISTS (SELECT 1 FROM owner_report_locks k WHERE k.stage = 'o2' AND k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', a.id)))) AS movable
      FROM owner_statements st JOIN owner_adjustments a ON a.owner_id = st.owner_id AND a.reference = 'carry:' || substr(st.period_start, 1, 7) || ':' || a.unit_id
      LEFT JOIN owner_statements s ON s.id = a.statement_id
      WHERE st.id ${IN} ORDER BY a.occurred_on, a.id`, list),
  ]);
  const at = nowIso();
  const inserts: Record<string, unknown>[] = [], removes: string[] = [], named: Record<string, unknown>[] = [], audits: AuditEntry[] = [];
  const audit = (id: string, change: Pick<AuditEntry, 'before' | 'after'>) => audits.push({ actorId: by.userId, actorLabel: by.fullName, action: 'owner_adjustment.carried', entityTable: 'owner_adjustments', entityId: id, ...change });
  const units = statements.flatMap(s => [...new Set([...short, ...written].filter(x => x.statement_id === s.id).map(x => x.unit_id))].map(unitId => ({ s, unitId })));
  const closed = await closedMonthsFor(tx, units.map(u => u.unitId), statements.map(s => s.month).sort()[0], 'o2');
  for (const { s: { id: statementId, owner_id: ownerId, month }, unitId } of units) {
    const amount = Number(short.find(x => x.statement_id === statementId && x.unit_id === unitId)?.amount ?? 0);
    const mine = written.filter(x => x.statement_id === statementId && x.unit_id === unitId);
    const plan = planCarry(amount, mine.map(x => ({ id: x.id, amount: Number(x.amount), movable: x.movable === true })));
    const gone = mine.filter(x => plan.remove.includes(x.id));
    for (const x of gone) {
      removes.push(x.id);
      audit(x.id, { before: { amount: Number(x.amount), month: x.month, state: x.state, from: month } });
    }
    let on = mine.filter(x => !gone.includes(x)).at(-1)?.month ?? null;
    if (plan.amount) {
      on = openMonthAfter(month, closed.get(unitId) ?? new Set());
      const row = {
        id: `adj-carry-${crypto.randomUUID()}`, owner_id: ownerId, unit_id: unitId, kind: plan.amount > 0 ? 'credit' : 'charge', amount: plan.amount,
        description: carriedFromText(monthLabel(month)), occurred_on: `${on}-01`, reference: carryRef(month, unitId), state: plan.amount < 0 && gone.some(x => x.state === 'held') ? 'held' : 'open',
      };
      inserts.push(row);
      audit(row.id, { after: { amount: row.amount, month: on, state: row.state, from: month } });
    }
    if (amount && on) named.push({ statement_id: statementId, unit_id: unitId, description: carriedText(monthLabel(on)) });
  }
  if (removes.length) await run(tx, `DELETE FROM owner_adjustments WHERE id ${IN}`, JSON.stringify(removes));
  if (inserts.length) await run(tx, `
    INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_by, created_at, updated_at)
    SELECT x.id, x.owner_id, x.unit_id, x.kind, x.amount, x.description, x.occurred_on, x.reference, x.state, 'stage_lock', ?, ?, ?
    FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, owner_id text, unit_id text, kind text, amount integer, description text, occurred_on text, reference text, state text)`,
    by.userId, at, at, JSON.stringify(inserts));
  if (named.length) await run(tx, `
    UPDATE statement_lines l SET description = x.description FROM jsonb_to_recordset(?::text::jsonb) AS x(statement_id text, unit_id text, description text)
    WHERE l.statement_id = x.statement_id AND l.unit_id = x.unit_id AND l.line_type = 'adjustment' AND l.category = 'carried'`, JSON.stringify(named));
  if (audits.length) await auditMany(tx, audits);
}
