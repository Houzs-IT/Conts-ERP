import { canReadBooks } from '../lib/houzs-perms';
import { requireActiveCompanyId } from '../lib/companyScope';
import { paginateAll } from '../lib/paginate-all';
import { BAD_DEPARTMENT, departmentQuery, resolveRoles } from '../../acc/rules';
import { classifyJournal, type JournalClass } from '../../acc/journal-class';
import { resolveJournalRefs } from '../../acc/journal-refs';
import { isReversalPair } from '../../acc/reversal-pairs';

const requirePerm = (c: any): boolean => canReadBooks(c);
const NO_PERM = { error: "You don't have permission to read the general ledger." };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type GlLine = {
  line_id: string; je_no: string; entry_date: string; source_type: string | null; source_doc_no: string | null;
  line_no: number; account_code: string; account_name: string | null; account_type: string | null;
  debit_sen: number; credit_sen: number; party_name: string | null; notes: string | null;
  reversed: boolean | null; reversed_by_je: string | null;
  unit_id?: string | null; project_id?: number | string | null;
};

export type LedgerLine = {
  lineId: string;
  date: string;
  jeNo: string;
  journal: JournalClass;
  counter: { code: string; name: string; more: number } | null;
  doc: string | null;
  doc2: string | null;
  description: string | null;
  who: string | null;
  unit: string | null;
  project: string | null;
  debitSen: number;
  creditSen: number;
  balanceSen: number;
  reversal: 'reversed' | 'contra' | '';
};

export type LedgerBlock = {
  code: string;
  name: string;
  type: string;
  openingSen: number;
  lines: LedgerLine[];
  debitSen: number;
  creditSen: number;
  closingSen: number;
};

export type LedgerReport = {
  from: string;
  to: string;
  showReversed: boolean;
  scope: { codes: string[]; fromCode: string | null; toCode: string | null; all: boolean };
  blocks: LedgerBlock[];
  totals: { debitSen: number; creditSen: number };
};

const DEBIT_SIDE = new Set(['ASSET', 'EXPENSE']);
export const naturalSen = (type: string | null, drSen: number, crSen: number): number =>
  DEBIT_SIDE.has(String(type ?? '').toUpperCase()) ? drSen - crSen : crSen - drSen;

const SELECT = 'line_id, je_no, entry_date, source_type, source_doc_no, line_no, account_code, account_name, account_type, debit_sen, credit_sen, party_name, notes, reversed, reversed_by_je';
const SELECT_TAGGED = `${SELECT}, unit_id, project_id`;
const missingColumn = (e: { code?: string } | null): boolean => e?.code === '42703';

const CHUNK = 150;
const chunks = <T>(xs: T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
};

export function counterOf(line: GlLine, entryLines: GlLine[]): LedgerLine['counter'] {
  const others = entryLines.filter((l) => l.line_id !== line.line_id);
  if (others.length === 0) return null;
  if (others.length === 1) return { code: others[0]!.account_code, name: String(others[0]!.account_name ?? ''), more: 0 };
  const mine = Number(line.debit_sen) - Number(line.credit_sen);
  const opposite = others.filter((l) => (Number(l.debit_sen) - Number(l.credit_sen)) * mine < 0);
  const pool = opposite.length > 0 ? opposite : others;
  const byAccount = new Map<string, { name: string; sen: number }>();
  for (const l of pool) {
    const at = byAccount.get(l.account_code) ?? { name: String(l.account_name ?? ''), sen: 0 };
    at.sen += Math.abs(Number(l.debit_sen) - Number(l.credit_sen));
    byAccount.set(l.account_code, at);
  }
  const ranked = [...byAccount.entries()].sort((a, b) => b[1].sen - a[1].sen || a[0].localeCompare(b[0]));
  const [code, top] = ranked[0]!;
  return { code, name: top.name, more: ranked.length - 1 };
}

type Read<T> = { ok: true; value: T } | { ok: false; reason: string };

async function tagLabels(sb: Parameters<typeof resolveJournalRefs>[0], companyId: number, lines: GlLine[]): Promise<Read<{ unit: Map<string, string>; project: Map<string, string> }>> {
  const unitIds = [...new Set(lines.map((l) => l.unit_id).filter((u): u is string => !!u).map(String))];
  const projectIds = [...new Set(lines.map((l) => l.project_id).filter((p) => p != null && p !== '').map(Number))];
  const unit = new Map<string, string>();
  const project = new Map<string, string>();
  for (const ids of chunks(unitIds)) {
    const { data, error } = await sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', ids);
    if (error) return { ok: false, reason: `units: ${error.message}` };
    for (const u of (data ?? []) as Array<{ id: string; building: string | null; unit_number: string | null; unit_code: string | null }>) {
      unit.set(String(u.id), `${u.building ?? ''} ${u.unit_code || u.unit_number || ''}`.trim() || String(u.id));
    }
  }
  for (const ids of chunks(projectIds)) {
    const { data, error } = await sb.schema('public').from('projects').select('id, code, name').eq('company_id', companyId).in('id', ids);
    if (error) return { ok: false, reason: `projects: ${error.message}` };
    for (const p of (data ?? []) as Array<{ id: number; code: string | null; name: string | null }>) {
      project.set(String(p.id), String(p.name || p.code || `Project ${p.id}`));
    }
  }
  return { ok: true, value: { unit, project } };
}

const byDateThenEntry = (a: GlLine, b: GlLine): number =>
  a.entry_date.localeCompare(b.entry_date) || a.je_no.localeCompare(b.je_no) || Number(a.line_no) - Number(b.line_no);

const UNIT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const ledgerReport = async (c: any): Promise<Response> => {
  if (!requirePerm(c)) return c.json(NO_PERM, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '').trim();
  const to = String(c.req.query('to') ?? '').trim();
  if (!DATE.test(from) || !DATE.test(to) || from > to) {
    return c.json({ error: 'bad_range', message: 'from and to must be YYYY-MM-DD, from no later than to.' }, 400);
  }
  const picked = String(c.req.query('accounts') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const fromCode = String(c.req.query('fromAccount') ?? '').trim() || null;
  const toCode = String(c.req.query('toAccount') ?? '').trim() || null;
  const showReversed = ['1', 'true'].includes(String(c.req.query('showReversed') ?? ''));
  const department = departmentQuery(c.req.query('department'));
  if (department === false) return c.json(BAD_DEPARTMENT, 400);
  const unitId = String(c.req.query('unit') ?? '').trim() || null;
  const projectRaw = String(c.req.query('project') ?? '').trim();
  const projectId = projectRaw ? Number(projectRaw) : null;
  if ((unitId && !UNIT_ID.test(unitId)) || (projectId != null && (!Number.isInteger(projectId) || projectId <= 0))) {
    return c.json({ error: 'bad_tag', message: 'unit is a unit id and project a project number.' }, 400);
  }
  const tagged = unitId != null || projectId != null;
  const sb = c.get('supabase');

  const { data: chartRaw, error: chartErr } = await sb.from('accounts')
    .select('account_code, account_name, account_type, is_active')
    .eq('company_id', co.companyId);
  if (chartErr) return c.json({ error: 'load_failed', reason: chartErr.message }, 500);
  const chart = ((chartRaw ?? []) as Array<{ account_code: string; account_name: string; account_type: string; is_active: boolean | null }>)
    .sort((a, b) => a.account_code.localeCompare(b.account_code));
  const inScope = (code: string): boolean => {
    if (picked.length > 0) return picked.includes(code);
    if (fromCode && code < fromCode) return false;
    if (toCode && code > toCode) return false;
    return true;
  };
  const scoped = chart.filter((a) => inScope(a.account_code));
  const all = picked.length === 0 && !fromCode && !toCode;
  const codes = scoped.map((a) => a.account_code);
  const codeSet = new Set(codes);
  const readAll = all || codes.length > 200;

  const readLedger = (select: string) => paginateAll<GlLine>((f, t) => {
    let q = sb.from('v_gl_entries').select(select).eq('company_id', co.companyId).lte('entry_date', to);
    if (!readAll) q = q.in('account_code', codes.length > 0 ? codes : ['—none—']);
    if (department) q = q.eq('department', department);
    if (unitId) q = q.eq('unit_id', unitId);
    if (projectId != null) q = q.eq('project_id', projectId);
    return q.order('line_id').range(f, t);
  });
  let select = SELECT_TAGGED;
  let ledger = await readLedger(select);
  if (ledger.error && missingColumn(ledger.error) && !tagged) {
    select = SELECT;
    ledger = await readLedger(select);
  }
  if (ledger.error) return c.json({ error: 'load_failed', reason: String((ledger.error as { message?: string }).message ?? ledger.error) }, 500);
  const lines = (ledger.data ?? []).filter((l) => codeSet.has(l.account_code));
  const period = lines.filter((l) => l.entry_date >= from);
  const counted = (l: GlLine): boolean => !isReversalPair(l);

  const jeNoSet = new Set(period.map((l) => l.je_no));
  const jeNos = [...jeNoSet];
  const entryLines = new Map<string, GlLine[]>();
  const remember = (l: GlLine) => { const at = entryLines.get(l.je_no) ?? []; at.push(l); entryLines.set(l.je_no, at); };
  if (readAll && !department && !tagged) {
    for (const l of ledger.data ?? []) if (jeNoSet.has(l.je_no)) remember(l);
  } else {
    for (const ns of chunks(jeNos)) {
      const { data, error } = await paginateAll<GlLine>((f, t) =>
        sb.from('v_gl_entries').select(select).eq('company_id', co.companyId).in('je_no', ns).order('line_id').range(f, t));
      if (error) return c.json({ error: 'load_failed', reason: String((error as { message?: string }).message ?? error) }, 500);
      for (const l of data ?? []) remember(l);
    }
  }

  const narration = new Map<string, string | null>();
  for (const ns of chunks(jeNos)) {
    const { data, error } = await sb.from('journal_entries').select('je_no, narration').eq('company_id', co.companyId).in('je_no', ns);
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    for (const j of (data ?? []) as Array<{ je_no: string; narration: string | null }>) narration.set(j.je_no, j.narration ?? null);
  }
  const partyOf = (jeNo: string): string | null => (entryLines.get(jeNo) ?? []).map((l) => l.party_name).find((p) => p != null && p !== '') ?? null;
  const refs = await resolveJournalRefs(sb, co.companyId, jeNos.map((jeNo) => {
    const first = (entryLines.get(jeNo) ?? [])[0];
    return { jeNo, sourceType: first ? first.source_type : null, sourceDocNo: first ? first.source_doc_no : null, partyName: partyOf(jeNo), notes: narration.get(jeNo) ?? null };
  }));
  if (!refs.ok) return c.json({ error: 'load_failed', reason: refs.reason }, 500);
  const cash = (await resolveRoles(sb, co.companyId)).CASH;
  const tags = await tagLabels(sb, co.companyId, period.filter((l) => showReversed || counted(l)));
  if (!tags.ok) return c.json({ error: 'load_failed', reason: tags.reason }, 500);
  const unitOf = (l: GlLine): string | null => (l.unit_id ? tags.value.unit.get(String(l.unit_id)) ?? String(l.unit_id) : null);
  const projectOf = (l: GlLine): string | null =>
    (l.project_id != null && l.project_id !== '' ? tags.value.project.get(String(Number(l.project_id))) ?? `Project ${l.project_id}` : null);

  const blocks: LedgerBlock[] = [];
  for (const a of scoped) {
    const mine = lines.filter((l) => l.account_code === a.account_code);
    const before = mine.filter((l) => l.entry_date < from && counted(l));
    const opening = naturalSen(a.account_type, before.reduce((s, l) => s + Number(l.debit_sen), 0), before.reduce((s, l) => s + Number(l.credit_sen), 0));
    const inPeriod = mine.filter((l) => l.entry_date >= from && (showReversed || counted(l))).sort(byDateThenEntry);
    if (inPeriod.length === 0 && opening === 0) continue;
    let balance = opening;
    let dr = 0;
    let cr = 0;
    const out: LedgerLine[] = inPeriod.map((l) => {
      const counts = counted(l);
      const debitSen = Number(l.debit_sen);
      const creditSen = Number(l.credit_sen);
      if (counts) {
        dr += debitSen;
        cr += creditSen;
        balance += naturalSen(a.account_type, debitSen, creditSen);
      }
      const ref = refs.refs.get(l.je_no);
      const entry = entryLines.get(l.je_no) ?? [l];
      return {
        lineId: String(l.line_id),
        date: String(l.entry_date).slice(0, 10),
        jeNo: l.je_no,
        journal: classifyJournal(l.source_type, entry.map((x) => x.account_code), cash),
        counter: counterOf(l, entry),
        doc: ref?.doc ?? l.source_doc_no ?? null,
        doc2: ref?.doc2 ?? null,
        description: (l.notes && String(l.notes)) || narration.get(l.je_no) || null,
        who: ref?.who ?? l.party_name ?? null,
        unit: unitOf(l),
        project: projectOf(l),
        debitSen,
        creditSen,
        balanceSen: balance,
        reversal: l.reversed === true ? 'reversed' : l.reversed_by_je != null ? 'contra' : '',
      };
    });
    blocks.push({ code: a.account_code, name: a.account_name, type: a.account_type, openingSen: opening, lines: out, debitSen: dr, creditSen: cr, closingSen: balance });
  }

  const report: LedgerReport = {
    from, to, showReversed,
    scope: { codes: picked, fromCode, toCode, all },
    blocks,
    totals: { debitSen: blocks.reduce((s, b) => s + b.debitSen, 0), creditSen: blocks.reduce((s, b) => s + b.creditSen, 0) },
  };
  return c.json(report);
};
