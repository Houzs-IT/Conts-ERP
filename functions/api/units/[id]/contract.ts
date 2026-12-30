import { type Env, all, one, run, json, fail, audit, nowIso } from '../../../_lib/db';
import { requireSession, hasColumn } from '../../../_lib/auth';
import { can } from '../../../_lib/access';
import { todayMyt } from '../../../_lib/ops';
import { statementSettings, type Query } from '../../../_lib/ownerStatement';
import { invalidDraft, draftColumns, managedColumns, notRenewedColumn, rentToRentColumns, modelOf, isRevenueModel, termsDiffer, MODEL_LABEL, type ContractDraft } from '../../../_lib/revenueModel';
import { contractView, unitExample, lastMonth } from '../../../_lib/unitContract';
import { heldContract } from '../../../_lib/datedRows';
import { purposeReady, codeOf, offeredTypes, type Purpose } from '../../../_lib/unitPurpose';
import { contractTypes, optionsOfType, NO_GRR, type ContractTypeRow, type ContractTypeOptions } from '../../../_lib/contractTypes';
import { isPlaceholderOwner } from '../../../_lib/placeholderOwner';
import { tenantBillsOf } from '../../../../src/lib/managedRent';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A statement in these states keeps the figures it was made with. */
const FINAL_STATES = "('finalised', 'sent', 'paid')"; // vocab-ok: the states as stored
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
/** A contract with the stand-in owner would be a contract with nobody. */
const PICK_OWNER = 'Pick the owner on the Details tab first.';

/** An owner_contracts row in the History panel's words (money in sen, dates as YYYY-MM-DD). */
function termsOf(r: Record<string, unknown>): Record<string, unknown> {
  const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
  const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
  return {
    contractCode: r.contract_code ?? null, revenueModel: r.revenue_model ?? null,
    fee: num(r.management_fee_pct), agentPct: num(r.agent_fee_pct), agentName: r.agent_name ?? null,
    rent: num(r.grr_amount), guarantee: num(r.minimum_guarantee), yearlyGuarantee: num(r.minimum_guarantee_annual),
    tenantName: r.tenant_name ?? null, startsOn: day(r.starts_on), endsOn: day(r.ends_on), renewsOn: day(r.renews_on),
    notRenewed: r.not_renewed == null ? null : Number(r.not_renewed) === 1,
    // Only a managed unit's contract says who collects the rent (0527).
    ...(r.rent_collected_by ? { rentCollectedBy: r.rent_collected_by, tenantPays: r.rent_collected_by === 'company' ? tenantBillsOf(r.tenant_pays as string | null) : null } : {}),
  };
}

function optionsForDraft(types: readonly ContractTypeRow[], draft: ContractDraft): ContractTypeOptions {
  const model = isRevenueModel(draft.revenueModel) ? draft.revenueModel : 'management';
  return optionsOfType(types, draft.contractCode || codeOf(types, model), model);
}

async function unitOf(env: Env, id: string) {
  const ready = await purposeReady(env);
  return one<any>(env, `
    SELECT ${ready ? 'u.purpose,' : "'rental' AS purpose,"} u.id, u.owner_id, u.contract_id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.package, u.split_kind, u.split_value, u.misc_charges, p.name AS property_name, o.display_name AS owner_name
    FROM units u JOIN properties p ON p.id = u.property_id JOIN owners o ON o.id = u.owner_id WHERE u.id = ?`, id);
}

/** GET /api/units/:id/contract[?month=YYYY-MM] — the contract in force (one revenue model and its fields), the unit's
 *  earlier contracts, and last month's statement for this unit worked out by the statement engine (the example the
 *  Contract tab shows). Finance and management only: it carries the owner's money. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!(session.manage || can(session, 'finance', 'view'))) return fail('FORBIDDEN', 'Contracts are visible to finance and management.', 403);
  const id = String(params.id);
  const u = await unitOf(env, id);
  if (!u) return fail('NOT_FOUND', 'That unit no longer exists.', 404);
  const url = new URL(request.url);
  const month = MONTH.test(url.searchParams.get('month') ?? '') ? url.searchParams.get('month')! : lastMonth(todayMyt());

  const q: Query = (sql, ...args) => all(env, sql, ...args);
  const [settings, types, rows, shared, example, finals] = await Promise.all([
    statementSettings(q), contractTypes(env),
    all<any>(env, `SELECT * FROM owner_contracts WHERE unit_id = ? OR id = ? ORDER BY starts_on DESC, created_at DESC`, id, u.contract_id),
    u.contract_id ? one<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM units WHERE contract_id = ? AND id <> ?', u.contract_id, id) : Promise.resolve(null),
    unitExample(q, id, month, { env }),
    // The owner's months whose statement is final: "From which month?" starts after the last of them.
    all<{ month: string }>(env, `SELECT DISTINCT substr(period_start, 1, 7) AS month FROM owner_statements WHERE owner_id = ? AND state IN ${FINAL_STATES} ORDER BY 1`, u.owner_id),
  ]);
  const current = rows.find(r => r.id === u.contract_id) ?? null;
  const view = contractView(current, u, settings.defaultFeePct, Number(shared?.n ?? 0), types);
  // A new contract set to start later: the unit is already on its record, so say which one applies until then.
  const before = heldContract(current, rows, todayMyt());
  return json({
    generatedAt: nowIso(), month,
    unit: { id, label: `${u.property_name} ${u.unit_number}`, ownerId: u.owner_id, ownerName: u.owner_name, purpose: u.purpose as Purpose },
    // The contract types this unit may take: the active ones and its own, the same for every purpose (migration 0181).
    allowedCodes: offeredTypes(types, current ? view.contractCode : null).map(t => t.code),
    current: view,
    untilThen: before ? contractView(before, u, settings.defaultFeePct, 0, types) : null,
    history: rows.filter(r => r.id !== u.contract_id).map(r => contractView(r, u, settings.defaultFeePct, 0, types)),
    example,
    finalMonths: finals.map(r => r.month),
  });
};

/** POST /api/units/:id/contract { ...draft, month? } — the example for terms not saved yet. Writes nothing. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Contracts are visible to finance and management.', 403);
  const id = String(params.id);
  const b = await request.json<ContractDraft & { month?: string }>().catch(() => null);
  if (!b) return fail('VALIDATION', 'Nothing to work out.', 422);
  const draft = { ...b, startsOn: b.startsOn || '2000-01-01' };
  const options = optionsForDraft(await contractTypes(env), draft);
  const fields = invalidDraft(draft, options);
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the contract details.', 422, fields);
  const u = await unitOf(env, id);
  if (!u) return fail('NOT_FOUND', 'That unit no longer exists.', 404);
  if (isPlaceholderOwner(u.owner_name)) return fail('VALIDATION', PICK_OWNER, 422);
  const month = MONTH.test(b.month ?? '') ? b.month! : lastMonth(todayMyt());
  const columns = draftColumns(draft, options);
  const example = await unitExample((sql, ...args) => all(env, sql, ...args), id, month, { draftTerms: { ...columns, ...managedColumns(draft, options), not_renewed: notRenewedColumn(draft, columns, options) } });
  return json({ month, example });
};

/** PUT /api/units/:id/contract { ...draft, mode: 'update' | 'new', effectiveFrom?: 'YYYY-MM' }
 *  'update' changes the contract in force. When the terms the statements are worked out on change (termsDiffer), the
 *  Contract tab asks from which month (chew, 11 Dec 2026): `effectiveFrom` after the contract's first month ends it the
 *  day before that month and carries it on from the month's 1st with the new terms, so the months before keep the old
 *  terms in the Unit report and on statements. Without it, or from the contract's first month, every month of the
 *  contract changes. A contract record shared with other units (older agreements covered all of an owner's units) is
 *  not changed under them: this unit gets its own copy with the new terms.
 *  'new' starts a new contract from its start date: the one in force ends the day before and stays in the unit's
 *  history. Statements already final keep the figures they were made with; provisional ones change when regenerated. */
export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Only finance and management can change a contract.', 403);
  const id = String(params.id);
  const b = await request.json<ContractDraft & { mode?: string; effectiveFrom?: string }>().catch(() => null);
  if (!b) return fail('VALIDATION', 'Nothing to save.', 422);
  const types = await contractTypes(env);
  const options = optionsForDraft(types, b);
  const fields = invalidDraft(b, options);
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the contract details.', 422, fields);
  const u = await unitOf(env, id);
  if (!u) return fail('NOT_FOUND', 'That unit no longer exists.', 404);
  if (isPlaceholderOwner(u.owner_name)) return fail('VALIDATION', PICK_OWNER, 422);

  const cur = u.contract_id ? await one<any>(env, 'SELECT * FROM owner_contracts WHERE id = ?', u.contract_id) : null;
  // The staff's code decides the model; a request with only a model (older screens) takes that model's code.
  const model = b.revenueModel;
  if (!isRevenueModel(model)) return fail('VALIDATION', 'Check the contract details.', 422, { revenueModel: 'Pick one income model.' });
  if (model === 'grr' || b.contractCode === 'GRR') return fail('VALIDATION', NO_GRR, 422, { contractCode: NO_GRR });
  const code = typeof b.contractCode === 'string' && b.contractCode ? b.contractCode : codeOf(types, model);
  const type = types.find(t => t.code === code);
  if (!type) return fail('VALIDATION', 'Check the contract details.', 422, { contractCode: `${code} is not a contract type.` });
  if (type.revenueModel !== model) return fail('VALIDATION', 'Check the contract details.', 422, { contractCode: `${code} is worked out as ${MODEL_LABEL[type.revenueModel]}, not ${MODEL_LABEL[model]}.` });
  const curModel = cur ? modelOf({ ...cur, contract_id: cur.id, package: u.package }) : null;
  const curCode = cur && curModel ? codeOf(types, curModel, cur.contract_code) : null;
  if (!type.isActive && code !== curCode) {
    const allowed = offeredTypes(types, curCode).map(t => t.code);
    return fail('VALIDATION', `${code} (${type.label}) is hidden, so a contract cannot take it. A unit can take ${allowed.join(', ')}.`, 422, { contractCode: `Pick ${allowed.join(' or ')}.` });
  }
  const columns = draftColumns(b, options);
  const c = {
    ...columns, ...((await purposeReady(env)) ? { contract_code: code } : {}),
    ...((await hasColumn(env, 'owner_contracts', 'rent_out_amount')) ? rentToRentColumns(b) : {}),
    // Not renewed (0450c): a rent stops at the end date.
    ...((await hasColumn(env, 'owner_contracts', 'not_renewed')) ? { not_renewed: notRenewedColumn(b, columns, options) } : {}),
    // Who collects a managed unit's rent, and the bills its tenant pays (0527).
    ...((await hasColumn(env, 'owner_contracts', 'rent_collected_by')) ? managedColumns(b, options) : {}),
  }, now = nowIso();
  const shared = cur ? Number((await one<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM units WHERE contract_id = ? AND id <> ?', cur.id, id))?.n ?? 0) : 0;
  const mode = b.mode === 'new' ? 'new' : 'update';
  if (mode === 'new' && cur && cur.starts_on && c.starts_on <= String(cur.starts_on).slice(0, 10)) {
    return fail('VALIDATION', 'A new contract must start after the current one.', 422, { startsOn: `Start after ${String(cur.starts_on).slice(0, 10)}.` });
  }

  // From which month the new terms apply: a month after the contract's first (its start as in the form).
  const from = mode === 'update' && cur && curModel && MONTH.test(b.effectiveFrom ?? '') && b.effectiveFrom! > c.starts_on.slice(0, 7)
    && termsDiffer(cur, curModel, curCode, c, code) ? `${b.effectiveFrom}-01` : null;
  const ygrr = curModel === 'management_yearly_guarantee' && c.revenue_model === 'management_yearly_guarantee';
  if (from) {
    const check = (why: string) => fail('VALIDATION', 'Check the month the new terms apply from.', 422, { effectiveFrom: why });
    if (shared) return check('This contract record also covers other units of the owner. Change the terms from the contract start, or start a new contract.');
    if (c.ends_on && c.ends_on < from) return check(`The contract ends on ${c.ends_on}. Pick a month before then, or change the end date first.`);
    if (ygrr && Number(cur.minimum_guarantee_annual ?? 0) !== Number(c.minimum_guarantee_annual ?? 0)) {
      return check('A new yearly minimum covers a whole contract year. Change it from the contract start, or start a new contract.');
    }
  }
  // PS YGRR: the day its guarantee years count from (ygrrSpan) stays with it. A contract that carries an earlier one on
  // keeps that day through later saves; a change from a later month passes it on (the start in the form, if none yet).
  const carried = ygrr && cur.guarantee_starts_on && String(cur.guarantee_starts_on).slice(0, 10) !== String(cur.starts_on ?? '').slice(0, 10)
    ? String(cur.guarantee_starts_on).slice(0, 10) : null;
  if (ygrr && (carried || from)) c.guarantee_starts_on = carried ?? c.starts_on;

  const cols = Object.keys(c) as (keyof typeof c)[];
  let contractId: string;
  let after: Record<string, unknown> | null = null;
  if (cur && from) {
    // The contract in force ends the day before; one with the new terms carries it on from the 1st, to the end date in
    // the form. The old one keeps its terms (and its start, as corrected in the form) for the months before.
    contractId = crypto.randomUUID();
    const next = { ...c, starts_on: from };
    await run(env, `INSERT INTO owner_contracts (id, owner_id, unit_id, created_at, ${cols.join(', ')}) VALUES (?, ?, ?, ?, ${cols.map(() => '?').join(', ')})`,
      contractId, u.owner_id, id, now, ...cols.map(k => next[k]));
    // Its end is now a change of terms, not the end of the agreement: not "not renewed" (0450c) any more.
    await run(env, `UPDATE owner_contracts SET starts_on = ?, ends_on = ?, unit_id = COALESCE(unit_id, ?)${ygrr ? ', guarantee_starts_on = ?' : ''}${'not_renewed' in c ? ', not_renewed = 0' : ''} WHERE id = ?`,
      c.starts_on, dayBefore(from), id, ...(ygrr ? [c.guarantee_starts_on] : []), cur.id);
    await run(env, 'UPDATE units SET contract_id = ?, updated_at = ? WHERE id = ?', contractId, now, id);
    // History shows the month and the terms that changed; the new record's start is that month, so it is left out.
    after = { unitId: id, ...termsOf(next), startsOn: undefined, effectiveFrom: from, previous: cur.id };
  } else if (cur && mode === 'update' && !shared) {
    contractId = cur.id;
    await run(env, `UPDATE owner_contracts SET ${cols.map(k => `${k} = ?`).join(', ')}, unit_id = COALESCE(unit_id, ?) WHERE id = ?`, ...cols.map(k => c[k]), id, cur.id);
  } else {
    contractId = crypto.randomUUID();
    await run(env, `INSERT INTO owner_contracts (id, owner_id, unit_id, created_at, ${cols.join(', ')}) VALUES (?, ?, ?, ?, ${cols.map(() => '?').join(', ')})`,
      contractId, u.owner_id, id, now, ...cols.map(k => c[k]));
    if (cur && mode === 'new') {
      const dayBefore = new Date(Date.parse(`${c.starts_on}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
      // The old contract ends the day before; a shared record keeps serving its other units, so its end is left alone.
      if (!shared && (!cur.ends_on || String(cur.ends_on).slice(0, 10) >= c.starts_on)) await run(env, 'UPDATE owner_contracts SET ends_on = ? WHERE id = ?', dayBefore, cur.id);
      if (!cur.unit_id && !shared) await run(env, 'UPDATE owner_contracts SET unit_id = ? WHERE id = ?', id, cur.id);
    }
    await run(env, 'UPDATE units SET contract_id = ?, updated_at = ? WHERE id = ?', contractId, now, id);
  }
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: mode === 'new' ? 'contract.renew' : 'contract.update', entityTable: 'owner_contracts', entityId: contractId,
    // The terms as the History panel reads them, before and after; an update keeps what the request left out.
    before: cur ? { ...termsOf(cur), ...(from ? { startsOn: undefined } : {}) } : null,
    after: after ?? { unitId: id, ...termsOf(cur && mode === 'update' ? { ...cur, ...c } : c), splitFrom: shared ? cur?.id : undefined },
  });
  return json({ id: contractId, revenueModel: c.revenue_model, label: MODEL_LABEL[c.revenue_model], split: !!(cur && shared && mode === 'update' && !from), from });
};
