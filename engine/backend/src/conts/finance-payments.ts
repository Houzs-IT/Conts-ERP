import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { fieldChange, compactChanges, recordEntityAudit, type AuditActor } from '../scm/lib/entity-audit';
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { isMissingRpc } from '../scm/lib/rpc-missing';
import { paginateAll } from '../scm/lib/paginate-all';
import { recoveriesOf } from './owner-recovery';
import { EDIT_KEY } from './petty-cash-routes';
import { allRows, inChunks, monthRange, staffNames } from './petty-cash-store';
import { staffByEmail } from './staff-identity';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they serve */
type Db = any;
type Ctx = any;

/** The account finance's maintenance payments are booked on. 650-0050 and 650-0110 are not charged to owners. */
export const FINANCE_ACCOUNT = '650-0120';
export const FINANCE_FROM = '2026-11';
export const FINANCE_SOURCES = ['PV', 'API', 'ACJ'] as const;
export type FinanceSource = (typeof FINANCE_SOURCES)[number];
export type Placement = 'o2' | 'deduction';
export const PLACEMENTS: readonly Placement[] = ['o2', 'deduction'];
export const MAX_CHARGES = 20;

export type FinanceCharge = {
  unitId: string; unitLabel: string | null; amountSen: number; placement: Placement;
  landsIn: string | null;
  setBy: string | null; setAt: string | null;
};
export type FinanceRow = {
  lineId: string; date: string; source: FinanceSource; docNo: string; jeNo: string;
  what: string | null; paidTo: string | null; unitId: string | null; unitLabel: string | null; amountSen: number;
  reversed: boolean;
  /** The units whose owner already pays the line's payment request back (0352): not charged again here. */
  requestRecoveries: Array<{ unitId: string; unitLabel: string | null; amountSen: number; charged: boolean }>;
  charges: FinanceCharge[];
};
export type FinancePayments = {
  account: string; listedFrom: string;
  listed: boolean;
  ready: boolean;
  rows: FinanceRow[];
  totals: { lines: number; amountSen: number; chargedSen: number };
};

type GlRow = {
  line_id: string; je_no: string; entry_date: string; source_type: string; source_doc_no: string | null;
  account_code?: string; debit_sen: number | string | null; notes: string | null; reversed: boolean | null; company_id?: number;
};
type ChargeRow = { line_id: string; unit_id: string; amount_sen: number | string; placement: string; lands_in: string | null; set_by: string | null; set_at: string | null };
const GL_COLS = 'line_id, je_no, entry_date, source_type, source_doc_no, account_code, debit_sen, notes, reversed, company_id';
const CHARGE_COLS = 'line_id, unit_id, amount_sen, placement, lands_in, set_by, set_at';

const notThere = (e: unknown): boolean => ['42P01', '42703', 'PGRST205'].includes(String((e as { code?: string } | null)?.code ?? ''));

export function whatOf(notes: string | null | undefined, docNo: string | null | undefined): string | null {
  let t = String(notes ?? '').trim();
  const tail = docNo ? ` — ${docNo}` : null;
  if (tail && t.endsWith(tail)) t = t.slice(0, -tail.length).trim();
  return t || null;
}
export function paidToOf(narration: string | null | undefined): string | null {
  const n = String(narration ?? '').trim();
  const m = / — (.+)$/.exec(n) ?? / · ([^·]+)$/.exec(n);
  const who = m?.[1]?.replace(/\s+/g, ' ').trim();
  return who || null;
}

async function documentsOf(sb: Db, companyId: number, rows: GlRow[]): Promise<{ claimVouchers: Set<string>; requestsOf: Map<string, string[]> }> {
  const pvNos = [...new Set(rows.filter((r) => r.source_type === 'PV' && r.source_doc_no).map((r) => String(r.source_doc_no)))];
  const apNos = [...new Set(rows.filter((r) => r.source_type === 'API' && r.source_doc_no).map((r) => String(r.source_doc_no)))];
  const [pvs, aps] = await Promise.all([
    inChunks<{ id: string; pv_number: string; payment_request_id: string | null; staff_receipt_id: string | null; petty_cash_float_id: string | null }>(pvNos, (part, f, t) =>
      sb.from('payment_vouchers').select('id, pv_number, payment_request_id, staff_receipt_id, petty_cash_float_id').eq('company_id', companyId)
        .in('pv_number', part).order('id').range(f, t)),
    inChunks<{ invoice_number: string; payment_request_id: string | null }>(apNos, (part, f, t) =>
      sb.from('ap_invoices').select('id, invoice_number, payment_request_id').eq('company_id', companyId).in('invoice_number', part).order('id').range(f, t)),
  ]);
  const pvLines = await inChunks<{ pv_id: string; payment_request_id: string | null; staff_receipt_id: string | null }>(pvs.map((p) => String(p.id)), (part, f, t) =>
    sb.from('payment_voucher_lines').select('id, pv_id, payment_request_id, staff_receipt_id').in('pv_id', part).order('id').range(f, t));
  const claimVouchers = new Set<string>();
  const requestsOf = new Map<string, string[]>();
  const add = (doc: string, req: string | null | undefined) => {
    if (!req) return;
    const list = requestsOf.get(doc) ?? [];
    if (!list.includes(String(req))) list.push(String(req));
    requestsOf.set(doc, list);
  };
  const pvNoOf = new Map(pvs.map((p) => [String(p.id), String(p.pv_number)]));
  for (const p of pvs) {
    if (p.staff_receipt_id || p.petty_cash_float_id) claimVouchers.add(String(p.pv_number));
    add(`PV ${p.pv_number}`, p.payment_request_id);
  }
  for (const l of pvLines) {
    const no = pvNoOf.get(String(l.pv_id));
    if (!no) continue;
    if (l.staff_receipt_id) claimVouchers.add(no);
    add(`PV ${no}`, l.payment_request_id);
  }
  for (const a of aps) add(`API ${a.invoice_number}`, a.payment_request_id);
  return { claimVouchers, requestsOf };
}

async function requestRecoveriesOf(sb: Db, requestsOf: Map<string, string[]>): Promise<Map<string, Array<{ unitId: string; amountSen: number; charged: boolean }>>> {
  const ids = [...new Set([...requestsOf.values()].flat())];
  const byRequest = ids.length ? await recoveriesOf(sb, ids, 'request') : new Map();
  const out = new Map<string, Array<{ unitId: string; amountSen: number; charged: boolean }>>();
  for (const [doc, reqs] of requestsOf) {
    const list = reqs.flatMap((r) => byRequest.get(r) ?? []);
    if (list.length) out.set(doc, list.map((x: { unitId: string; amountSen: number; charged: boolean }) => ({ unitId: x.unitId, amountSen: x.amountSen, charged: x.charged })));
  }
  return out;
}

async function unitLabels(sb: Db, ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const units = await inChunks<{ id: string; building: string; unit_number: string; unit_code: string | null }>(want, (part, f, t) =>
    sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', part).order('id').range(f, t));
  return new Map(units.map((u) => [String(u.id), `${u.building} ${u.unit_code || u.unit_number}`]));
}

async function chargesOf(sb: Db, lineIds: string[]): Promise<{ ready: boolean; byLine: Map<string, ChargeRow[]> }> {
  const byLine = new Map<string, ChargeRow[]>();
  for (let i = 0; i < Math.max(lineIds.length, 1); i += 150) {
    const part = lineIds.slice(i, i + 150);
    const r = await paginateAll<ChargeRow>((f, t) => sb.from('ledger_owner_charges').select(CHARGE_COLS).in('line_id', part.length ? part : ['-'])
      .order('line_id').order('unit_id').range(f, t));
    if (r.error) {
      if (notThere(r.error)) return { ready: false, byLine: new Map() };
      throw new Error(`finance payments: charges: ${(r.error as { message?: string }).message ?? 'failed'}`);
    }
    for (const c of (r.data ?? []) as ChargeRow[]) byLine.set(String(c.line_id), [...(byLine.get(String(c.line_id)) ?? []), c]);
  }
  return { ready: true, byLine };
}

const debitOf = (r: GlRow): number => Number(r.debit_sen ?? 0);
const isSource = (s: string): s is FinanceSource => (FINANCE_SOURCES as readonly string[]).includes(s);

export async function financePayments(sb: Db, companyId: number, month: string): Promise<FinancePayments> {
  const range = monthRange(month);
  if (!range) throw new Error('finance payments: month must be YYYY-MM');
  const empty: FinancePayments = { account: FINANCE_ACCOUNT, listedFrom: FINANCE_FROM, listed: false, ready: true, rows: [], totals: { lines: 0, amountSen: 0, chargedSen: 0 } };
  if (month < FINANCE_FROM) return empty;
  const gl = (await allRows<GlRow>((f, t) => sb.from('v_gl_entries').select(GL_COLS).eq('company_id', companyId).eq('account_code', FINANCE_ACCOUNT)
    .in('source_type', [...FINANCE_SOURCES]).gte('entry_date', range.from).lt('entry_date', range.to)
    .order('entry_date').order('je_no').order('line_no').range(f, t)))
    .filter((r) => debitOf(r) > 0 && isSource(String(r.source_type)));
  const lineIds = gl.map((r) => String(r.line_id));
  const [docs, charges, lineUnits, narrations] = await Promise.all([
    documentsOf(sb, companyId, gl),
    chargesOf(sb, lineIds),
    inChunks<{ id: string; unit_id: string | null }>(lineIds, (part, f, t) => sb.from('journal_entry_lines').select('id, unit_id').in('id', part).order('id').range(f, t)),
    inChunks<{ je_no: string; narration: string | null }>([...new Set(gl.map((r) => String(r.je_no)))], (part, f, t) =>
      sb.from('journal_entries').select('id, je_no, narration').eq('company_id', companyId).in('je_no', part).order('id').range(f, t)),
  ]);
  const kept = gl.filter((r) => !(r.source_type === 'PV' && docs.claimVouchers.has(String(r.source_doc_no)))
    && (!r.reversed || (charges.byLine.get(String(r.line_id)) ?? []).length > 0));
  const recoveries = await requestRecoveriesOf(sb, docs.requestsOf);
  const unitOf = new Map(lineUnits.map((l) => [String(l.id), l.unit_id ?? null]));
  const narrationOf = new Map(narrations.map((j) => [String(j.je_no), j.narration]));
  const [labels, names] = await Promise.all([
    unitLabels(sb, [
      ...kept.map((r) => unitOf.get(String(r.line_id))),
      ...kept.flatMap((r) => (charges.byLine.get(String(r.line_id)) ?? []).map((c) => c.unit_id)),
      ...[...recoveries.values()].flat().map((x) => x.unitId),
    ]),
    staffNames(sb),
  ]);

  const rows: FinanceRow[] = kept.map((r) => {
    const unitId = unitOf.get(String(r.line_id)) ?? null;
    const doc = `${r.source_type} ${r.source_doc_no ?? ''}`;
    return {
      lineId: String(r.line_id), date: String(r.entry_date).slice(0, 10), source: r.source_type as FinanceSource, docNo: String(r.source_doc_no ?? ''),
      jeNo: String(r.je_no), what: whatOf(r.notes, r.source_doc_no), paidTo: paidToOf(narrationOf.get(String(r.je_no))),
      unitId, unitLabel: unitId ? labels.get(unitId) ?? null : null, amountSen: debitOf(r), reversed: !!r.reversed,
      requestRecoveries: (recoveries.get(doc) ?? []).map((x) => ({ ...x, unitLabel: labels.get(x.unitId) ?? null })),
      charges: (charges.byLine.get(String(r.line_id)) ?? []).map((c) => ({
        unitId: String(c.unit_id), unitLabel: labels.get(String(c.unit_id)) ?? null, amountSen: Number(c.amount_sen),
        placement: c.placement === 'deduction' ? 'deduction' : 'o2', landsIn: c.lands_in ?? null,
        setBy: c.set_by ? names.get(String(c.set_by)) ?? null : null, setAt: c.set_at ? String(c.set_at) : null,
      })),
    };
  });
  const standing = rows.filter((x) => !x.reversed);
  return {
    ...empty, listed: true, ready: charges.ready, rows,
    totals: {
      lines: standing.length, amountSen: standing.reduce((n, x) => n + x.amountSen, 0),
      chargedSen: rows.reduce((n, x) => n + x.charges.reduce((m, c) => m + c.amountSen, 0), 0),
    },
  };
}

export type ChargeInput = { unitId: string; amountSen: number; placement: Placement };
type SetResult = { ok: true; lineId: string; charges: FinanceCharge[] } | { ok: false; status: 404 | 409 | 422; error: string; message: string };
const refuse = (status: 404 | 409 | 422, error: string, message: string): SetResult => ({ ok: false, status, error, message });
const rm = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const chargesText = (list: Array<{ unitId: string; amountSen: number; placement: string }>, labels: Map<string, string>): string | null =>
  list.length ? [...list].sort((a, b) => a.unitId.localeCompare(b.unitId))
    .map((c) => `${labels.get(c.unitId) ?? c.unitId} ${rm(c.amountSen)} ${c.placement === 'o2' ? 'O2' : 'deduction'}`).join('; ') : null;

/** Replace a line's charges with these (none clears them). The database takes back what is removed, writes what is new,
 *  and refuses what it cannot do (a closed statement, a lock); a refusal changes nothing. */
export async function setFinanceCharges(sb: Db, companyId: number, lineId: string, wanted: ChargeInput[], by: string | null, actor?: AuditActor): Promise<SetResult> {
  const { data: line, error: le } = await sb.from('v_gl_entries').select(GL_COLS).eq('line_id', lineId).eq('company_id', companyId).maybeSingle();
  if (le) throw new Error(`charge owner: line: ${(le as { message?: string }).message ?? 'failed'}`);
  if (!line) return refuse(404, 'not_found', 'That payment is no longer in the ledger. Reload the list.');
  const r = line as GlRow;
  const doc = String(r.source_doc_no ?? '');
  const { ready, byLine } = await chargesOf(sb, [lineId]);
  if (!ready) return refuse(409, 'not_ready', 'Owners cannot be charged here yet: the database update for it is not in. Try again later.');
  const before = (byLine.get(lineId) ?? []).map((c) => ({ unitId: String(c.unit_id), amountSen: Number(c.amount_sen), placement: String(c.placement) }));
  if (wanted.length) {
    if (r.account_code !== FINANCE_ACCOUNT || debitOf(r) <= 0 || !isSource(String(r.source_type)) || String(r.entry_date).slice(0, 7) < FINANCE_FROM) {
      return refuse(409, 'not_finance', `Only a payment on ${FINANCE_ACCOUNT} from November 2026 is charged to an owner here.`);
    }
    if (r.reversed) return refuse(409, 'reversed', `${doc} was reversed in the ledger: remove its charges, and charge the payment that stands.`);
  }
  const docs = await documentsOf(sb, companyId, [r]);
  const added = wanted.filter((c) => !before.some((b) => b.unitId === c.unitId && b.amountSen === c.amountSen && b.placement === c.placement));
  if (added.length) {
    if (r.source_type === 'PV' && docs.claimVouchers.has(doc)) {
      return refuse(409, 'staff_claim', `${doc} pays a staff claim: the owner pays a claim back on the claim (Petty cash), not here.`);
    }
    /* A document posted again after a reversal (an AP invoice changed, an AutoCount document brought in again): what was
       charged on the reversed posting is taken off first, so its owners are not charged twice. */
    const earlier = await sb.from('v_gl_entries').select('line_id').eq('company_id', companyId).eq('source_type', r.source_type)
      .eq('source_doc_no', doc).eq('account_code', FINANCE_ACCOUNT).eq('reversed', true);
    if (earlier.error) throw new Error(`charge owner: earlier postings: ${(earlier.error as { message?: string }).message ?? 'failed'}`);
    const earlierIds = ((earlier.data ?? []) as Array<{ line_id: string }>).map((x) => String(x.line_id)).filter((x) => x !== lineId);
    if (earlierIds.length && [...(await chargesOf(sb, earlierIds)).byLine.values()].some((cs) => cs.length > 0)) {
      return refuse(409, 'charged_before', `${doc} was posted before and reversed, and its owners are still charged on that posting. `
        + 'Remove those charges first (its line marked Reversed in the ledger), then charge this one.');
    }
    const paidBack = (await requestRecoveriesOf(sb, docs.requestsOf)).get(`${r.source_type} ${doc}`) ?? [];
    const twice = added.find((c) => paidBack.some((x) => x.unitId === c.unitId));
    if (twice) {
      const label = (await unitLabels(sb, [twice.unitId])).get(twice.unitId) ?? 'this unit';
      return refuse(409, 'owner_pays_back', `The payment request behind ${doc} already has ${label}'s owner pay it back, so that owner is not charged twice.`);
    }
    const known = await unitLabels(sb, added.map((c) => c.unitId));
    const unknown = added.find((c) => !known.has(c.unitId));
    if (unknown) return refuse(422, 'unknown_unit', 'One of the units is not in Property OS. Choose it again.');
  }

  const { data, error } = await sb.rpc('set_ledger_owner_charges', {
    p_line: lineId, p_charges: wanted.map((c) => ({ unit_id: c.unitId, amount_sen: c.amountSen, placement: c.placement })), p_by: by,
  });
  if (error) {
    if (isMissingRpc(error)) return refuse(409, 'not_ready', 'Owners cannot be charged here yet: the database update for it is not in. Try again later.');
    if ((error as { code?: string }).code === 'P0001') return refuse(409, 'refused', String((error as { message?: string }).message ?? 'Not saved.'));
    throw new Error(`charge owner: save: ${(error as { message?: string }).message ?? 'failed'}`);
  }
  const saved = ((data ?? []) as ChargeRow[]).map((c) => ({ unitId: String(c.unit_id), amountSen: Number(c.amount_sen), placement: String(c.placement) }));
  const labels = await unitLabels(sb, [...before, ...saved].map((c) => c.unitId));
  const from = chargesText(before, labels), to = chargesText(saved, labels);
  if (from !== to) {
    await recordEntityAudit(sb, {
      entityType: 'LEDGER_OWNER_CHARGE', entityId: lineId, entityDocNo: doc, action: 'UPDATE', companyId, actor,
      fieldChanges: compactChanges([fieldChange('owner_charges', from, to)]),
      note: `Maintenance spend, Charge owner: ${r.je_no} (${doc}), ${rm(debitOf(r))}.`,
    });
  }
  return {
    ok: true, lineId,
    charges: ((data ?? []) as ChargeRow[]).map((c) => ({
      unitId: String(c.unit_id), unitLabel: labels.get(String(c.unit_id)) ?? null, amountSen: Number(c.amount_sen),
      placement: c.placement === 'deduction' ? 'deduction' : 'o2', landsIn: c.lands_in ?? null, setBy: null, setAt: c.set_at ? String(c.set_at) : null,
    })),
  };
}

/** The charges as sent: each a unit, an amount in sen above zero and a placement; no unit twice. A message when wrong. */
export function readCharges(raw: unknown): { ok: true; charges: ChargeInput[] } | { ok: false; message: string } {
  if (!Array.isArray(raw)) return { ok: false, message: 'Send the charges as a list.' };
  if (raw.length > MAX_CHARGES) return { ok: false, message: `One payment is split between at most ${MAX_CHARGES} units.` };
  const out: ChargeInput[] = [];
  for (const c of raw as Array<Record<string, unknown> | null>) {
    const unitId = typeof c?.unitId === 'string' ? c.unitId.trim() : '';
    const amountSen = Number(c?.amountSen);
    const placement = c?.placement;
    if (!unitId || unitId.length > 80) return { ok: false, message: 'Choose the unit for each charge.' };
    if (!(Number.isInteger(amountSen) && amountSen > 0)) return { ok: false, message: 'Enter what the owner pays, more than RM 0.00.' };
    if (!PLACEMENTS.includes(placement as Placement)) return { ok: false, message: 'Choose O2 or Add. ded. for each charge.' };
    if (out.some((x) => x.unitId === unitId)) return { ok: false, message: 'Each unit once: put its amounts together.' };
    out.push({ unitId, amountSen, placement: placement as Placement });
  }
  return { ok: true, charges: out };
}

export const setFinanceChargesHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const lineId = String(c.req.param('lineId') ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(lineId)) return c.json({ error: 'validation', message: 'That payment is not in the ledger. Reload the list.' }, 422);
  let body: Record<string, unknown> | null = null;
  try { body = await c.req.json(); } catch { body = null; }
  const read = readCharges(body?.charges);
  if (!read.ok) return c.json({ error: 'validation', message: read.message }, 422);
  const sb = c.get('supabase');
  const email = (c.get('user') as { email?: string } | undefined)?.email;
  const staff = email ? await staffByEmail(sb, email).catch(() => null) : null;
  try {
    const r = await setFinanceCharges(sb, co.companyId, lineId, read.charges, staff && staff !== 'unavailable' ? staff.userId : null,
      c.get('houzsUser') as AuditActor | undefined);
    return r.ok ? c.json(r) : c.json({ error: r.error, message: r.message }, r.status);
  } catch (e) { return c.json({ error: 'save_failed', reason: (e as Error).message }, 500); }
};
