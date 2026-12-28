// Conts only (not part of Houzs's code): the history of an AP invoice and of a hand-written journal: who entered it, who
// changed, posted, cancelled, reversed or deleted it, and from what to what (owner, 28 Dec 2026: before anybody changes
// an odd entry, find out who entered it). Kept as a payment voucher's is (scm/lib/entity-audit.ts) and read back by the
// History button on their pages (scm/routes/entity-audit-log.ts). A handler
//   1. opens the trail before its first write. When the history cannot be written the change is refused, so nothing is
//      changed without a name;
//   2. keeps a row once the change has gone through. What the row says is read from the record itself, before and after,
//      so a change that was refused or rolled back leaves none.
// The person is the one signed in (houzsUser; staff on a call Property OS forwards), never c.get('user'): that is the one
// shared account every SCM call runs as.
import {
  assertAuditWritable, auditUnavailableBody, compactChanges, fieldChange, recordEntityAudit,
  type AuditAction, type AuditActor, type EntityType, type FieldChange,
} from '../scm/lib/entity-audit';
import { chunkIn } from '../scm/lib/paginate-all';
import type { Staff } from './staff-identity';
import { isDepartmentDefault, loadSubDepartments, type SubDepartment } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
type Row = Record<string, any>;

type Kind = Extract<EntityType, 'AP_INVOICE' | 'JOURNAL_ENTRY'>;
type Line = {
  account: string; description: string | null; party: string | null; stockGroup: string | null;
  amountSen: number | null; debitSen: number | null; creditSen: number | null;
  department: string | null; team: string | null; project: number | null; unit: string | null;
};
type State = { no: string; status: string; supplier: string | null; head: Record<string, unknown>; lines: Line[] };
/** Null: there is no such record, or no longer. */
type Found = State | null | 'unread';

/** The most line changes one row lists: a bill made from a payment request has up to 500 lines. */
const MAX_LINE_CHANGES = 100;

const text = (v: unknown): string | null => (v == null || v === '' ? null : String(v));
/** What an AP invoice's line does not have (a debit, a party) stays null, and the other way round. */
const lineOf = (l: Row, own: Partial<Line>): Line => ({
  account: '', description: null, party: null, stockGroup: null, amountSen: null, debitSen: null, creditSen: null,
  department: text(l.department), team: text(l.sub_department_id), project: l.project_id == null ? null : Number(l.project_id), unit: text(l.unit_id), ...own,
});

const TAGS = 'department, sub_department_id, project_id, unit_id';
const STORED: Record<Kind, { table: string; header: string; lines: string; line: string; of: string; state: (h: Row, lines: Row[]) => State }> = {
  AP_INVOICE: {
    table: 'ap_invoices', header: 'invoice_number, supplier_id, supplier_invoice_ref, invoice_date, due_date, notes, provisional, total_sen, status',
    lines: 'ap_invoice_lines', of: 'invoice_id', line: `line_no, debit_account_code, description, amount_sen, item_group, ${TAGS}`,
    state: (h, lines) => ({
      no: String(h.invoice_number), status: String(h.status), supplier: text(h.supplier_id),
      head: {
        supplierInvoiceRef: text(h.supplier_invoice_ref), kind: h.provisional === true ? 'Quotation' : 'Formal invoice', invoiceDate: text(h.invoice_date), dueDate: text(h.due_date),
        notes: text(h.notes), totalSen: Number(h.total_sen ?? 0),
      },
      lines: lines.map((l) => lineOf(l, { account: String(l.debit_account_code), description: text(l.description), amountSen: Number(l.amount_sen), stockGroup: text(l.item_group) })),
    }),
  },
  JOURNAL_ENTRY: {
    table: 'journal_entries', header: 'je_no, entry_date, source_doc_no, narration, total_debit_sen, posted, reversed',
    lines: 'journal_entry_lines', of: 'journal_entry_id', line: `line_no, account_code, debit_sen, credit_sen, party_code, party_name, notes, ${TAGS}`,
    state: (h, lines) => ({
      no: String(h.je_no), status: h.reversed === true ? 'REVERSED' : h.posted === true ? 'POSTED' : 'DRAFT', supplier: null,
      head: { entryDate: text(h.entry_date), sourceDocNo: text(h.source_doc_no), narration: text(h.narration), totalSen: Number(h.total_debit_sen ?? 0) },
      lines: lines.map((l) => lineOf(l, {
        account: String(l.account_code), description: text(l.notes), party: text(l.party_name) ?? text(l.party_code),
        debitSen: Number(l.debit_sen) || null, creditSen: Number(l.credit_sen) || null,
      })),
    }),
  },
};

async function stateOf(sb: Db, kind: Kind, companyId: number | null, id: string): Promise<Found> {
  const s = STORED[kind];
  try {
    const header = sb.from(s.table).select(s.header).eq('id', id);
    const [h, l] = await Promise.all([
      (companyId == null ? header : header.eq('company_id', companyId)).maybeSingle(),
      sb.from(s.lines).select(s.line).eq(s.of, id).order('line_no'),
    ]);
    if (h.error || l.error) return 'unread';
    return h.data ? s.state(h.data as Row, (l.data ?? []) as Row[]) : null;
  } catch {
    return 'unread';
  }
}

type Names = { supplier: Map<string, string>; project: Map<string, string>; unit: Map<string, string>; teams: SubDepartment[] };

/** What the changed fields point at, as their pages name it. One that cannot be read stays as it is stored: a name is not
 *  worth losing the row for. */
async function namesOf(sb: Db, companyId: number | null, suppliers: Array<string | null>, lines: Line[]): Promise<Names> {
  const names: Names = { supplier: new Map(), project: new Map(), unit: new Map(), teams: [] };
  const ids = <T,>(values: Array<T | null>): T[] => [...new Set(values.filter((v): v is T => v != null))];
  const read = async (into: Map<string, string>, wanted: Array<string | number>, table: Db, columns: string, name: (r: Row) => string): Promise<void> => {
    if (wanted.length === 0) return;
    try {
      const { data } = await chunkIn<Row, string | number>(wanted, (part, from, to) => table().select(columns).in('id', part).order('id').range(from, to));
      for (const r of data) into.set(String(r.id), name(r).trim() || String(r.id));
    } catch { /* it stays as stored */ }
  };
  const inPublic = (table: string) => () => sb.schema('public').from(table);
  await Promise.all([
    read(names.supplier, ids(suppliers), () => sb.from('suppliers'), 'id, code, name', (r) => String(r.name || r.code || '')),
    read(names.project, ids(lines.map((l) => l.project)), inPublic('projects'), 'id, code, name', (r) => String(r.name || r.code || `Project ${r.id}`)),
    read(names.unit, ids(lines.map((l) => l.unit)), inPublic('conts_units'), 'id, building, unit_number, unit_code', (r) => `${r.building ?? ''} ${r.unit_code || r.unit_number || ''}`),
    (async () => {
      if (companyId == null || !lines.some((l) => l.department || l.team)) return;
      try {
        const loaded = await loadSubDepartments(sb, companyId);
        if (loaded.ok) names.teams = loaded.list;
      } catch { /* it stays as stored */ }
    })(),
  ]);
  return names;
}

/** A line as the screens show it: one that names no team reads as its department's own row, "Rental (general)". */
const shown = (l: Line, names: Names): Record<string, unknown> => ({
  account: l.account, description: l.description, party: l.party, stockGroup: l.stockGroup, amountSen: l.amountSen, debitSen: l.debitSen, creditSen: l.creditSen,
  department: names.teams.find((t) => (l.team ? t.id === l.team : t.department === l.department && isDepartmentDefault(t)))?.name ?? l.team ?? l.department,
  project: l.project == null ? null : names.project.get(String(l.project)) ?? l.project,
  unit: l.unit == null ? null : names.unit.get(l.unit) ?? l.unit,
});

/** The lines that differ. What is the same at the top and at the bottom is left out first, so a line added or taken out in
 *  the middle reads as that one line, not as every line below it. */
function changedLines(was: Line[], now: Line[]): { from: number; was: Line[]; now: Line[] } {
  const same = (a: Line | undefined, b: Line | undefined): boolean => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
  let top = 0;
  while (same(was[top], now[top])) top += 1;
  let end = 0;
  while (end < Math.min(was.length, now.length) - top && same(was.at(-1 - end), now.at(-1 - end))) end += 1;
  return { from: top, was: was.slice(top, was.length - end), now: now.slice(top, now.length - end) };
}

/** From -> to. A record just entered lists its header and how many lines it has; any other row, each line that differs. */
async function difference(sb: Db, companyId: number | null, action: AuditAction, was: State | null, now: State | null): Promise<{ changes: FieldChange[]; left: number }> {
  const lines = action === 'CREATE' && !was ? { from: 0, was: [], now: [] } : changedLines(was?.lines ?? [], now?.lines ?? []);
  const supplierMoved = was?.supplier !== now?.supplier;
  const names = await namesOf(sb, companyId, supplierMoved ? [was?.supplier ?? null, now?.supplier ?? null] : [], [...lines.was, ...lines.now]);
  const supplier = (s: State | null): string | null => (s?.supplier ? names.supplier.get(s.supplier) ?? s.supplier : null);
  const each = Array.from({ length: Math.max(lines.was.length, lines.now.length) }, (_, i) => i).flatMap((i) => {
    const a = lines.was[i] ? shown(lines.was[i], names) : {}, b = lines.now[i] ? shown(lines.now[i], names) : {};
    return compactChanges(Object.keys({ ...a, ...b }).map((k) => fieldChange(`line${lines.from + i + 1}.${k}`, a[k], b[k])));
  });
  return {
    changes: [
      ...compactChanges([
        /* An entry that replaces another is new itself, whatever the other one was. */
        fieldChange('status', action === 'CREATE' ? null : was?.status, now?.status),
        supplierMoved ? fieldChange('supplier', supplier(was), supplier(now)) : null,
        ...Object.keys((now ?? was)?.head ?? {}).map((k) => fieldChange(k, was?.head[k], now?.head[k])),
        fieldChange('lineCount', was?.lines.length, now?.lines.length),
      ]),
      ...each.slice(0, MAX_LINE_CHANGES),
    ],
    left: Math.max(0, each.length - MAX_LINE_CHANGES),
  };
}

const actorOf = (c: Ctx): AuditActor | null => {
  const staff = c.get('staff') as Staff | undefined;
  return (c.get('houzsUser') as AuditActor | undefined) ?? (staff ? { id: null, name: staff.name, email: staff.email } : null);
};

export type Trail = {
  /** One row: what was done, by whom, and what differs now from the row before. `id`: the record it is about, when that is
   *  only known now (a new one) or is another one (the entry that replaces a posted one). `changes`: what the record does
   *  not say itself, such as the number of the entry that reversed it. */
  keep: (action: AuditAction, more?: { id?: string; note?: string; changes?: Array<FieldChange | null> }) => Promise<void>;
};

/** The trail of a record as it now stands, without asking: for what the engine itself takes back half-way. */
export async function trailOf(c: Ctx, kind: Kind, companyId: number | null, id: string | null = null): Promise<Trail> {
  const sb = c.get('supabase');
  let at = id;
  let was: Found = id ? await stateOf(sb, kind, companyId, id) : null;
  return {
    keep: async (action, more = {}) => {
      at = more.id ?? at;
      if (!at) return;
      const now = await stateOf(sb, kind, companyId, at);
      const read = was !== 'unread' && now !== 'unread';
      const before = was === 'unread' ? null : was, after = now === 'unread' ? null : now;
      was = now;
      const told = read ? await difference(sb, companyId, action, before, after) : { changes: [], left: 0 };
      const changes = [...told.changes, ...compactChanges(more.changes ?? [])];
      /* What found nothing to do is not kept: a cancel or a delete that came too late, a save that changed nothing. */
      const done = action === 'DELETE' ? !after : action === 'CANCEL' ? before?.status !== after?.status : changes.length > 0 || !!more.note;
      if (read && !done) return;
      await recordEntityAudit(sb, {
        entityType: kind, entityId: at, entityDocNo: after?.no ?? before?.no ?? null, action, actor: actorOf(c), companyId, fieldChanges: changes,
        statusSnapshot: after?.status ?? null,
        note: [more.note, read ? null : 'What changed could not be read', told.left > 0 ? `${told.left} more line changes are not listed` : null].filter(Boolean).join('. ') || undefined,
      });
    },
  };
}

/** Before a handler's first write: the refusal when the history cannot be written now, else the record's trail. */
export async function openTrail(c: Ctx, kind: Kind, action: AuditAction, companyId: number | null, id: string | null = null): Promise<{ resp: Response } | Trail> {
  const [asked, trail] = await Promise.all([
    assertAuditWritable(c.get('supabase'), { entityType: kind, entityId: id, action, companyId }),
    trailOf(c, kind, companyId, id),
  ]);
  return asked.ok ? trail : { resp: c.json(auditUnavailableBody(), 409) };
}
