import { Hono } from 'hono';
import type { Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { scopeToCompany } from '../lib/companyScope';
import { canViewScmFinance, hasHouzsPerm } from '../lib/houzs-perms';
import { stripAuditFinance } from '../lib/finance-keys';
import { classifyAuditAuthor, type AuditAuthor } from '../shared/audit-author';

export const changeLog = new Hono<{ Bindings: Env; Variables: Variables }>();
changeLog.use('*', supabaseAuth);

/* WHO MAY READ IT. This endpoint shows every change every colleague made to
   every document in the company, which is a supervision surface and not an
   operational one — so it is limited to the same two keys the AutoCount Sync
   page carries, checked against the REAL caller inside the handler. That is
   stricter than the coarse `scm.access` umbrella /api/scm/* already applies,
   and it has to be. */
const READ_KEYS = ['scm.changelog.read', 'settings.manage'] as const;

const ENTITY_DOC_TYPES = {
  PO: 'PURCHASE_ORDER',
  DO: 'DELIVERY_ORDER',
  GRN: 'GRN',
} as const;

export type ChangeLogDocType = 'SO' | keyof typeof ENTITY_DOC_TYPES;

const ALL_DOC_TYPES: ChangeLogDocType[] = ['SO', 'PO', 'DO', 'GRN'];

const DEFAULT_HOURS = 24 * 7;
const MAX_HOURS = 24 * 120;

const ROW_CAP = 4000;
const DOC_CAP = 400;

type RawRow = {
  id: string;
  doc_no: string;
  doc_type: ChangeLogDocType;
  entity_id: string | null;
  action: string;
  actor_id: string | null;
  actor_name_snapshot: string | null;
  field_changes: unknown;
  status_snapshot: string | null;
  source: string | null;
  created_at: string;
};

export type ChangeLogChange = {
  id: string;
  at: string;
  author: AuditAuthor;
  who: string | null;
  action: string;
  source: string | null;
  status: string | null;
  fields: Array<{ field: string; from: unknown; to: unknown }>;
};

export type ChangeLogDocument = {
  docType: ChangeLogDocType;
  docNo: string;
  entityId: string | null;
  lastChangeAt: string;
  changeCount: number;
  people: string[];
  changes: ChangeLogChange[];
};

export type ChangeLogAuthorFilter = 'person' | 'machine' | 'all';

function parseAuthor(raw: string | undefined): ChangeLogAuthorFilter {
  return raw === 'machine' || raw === 'all' ? raw : 'person';
}

function parseDocTypes(raw: string | undefined): ChangeLogDocType[] {
  if (!raw || raw === 'all') return ALL_DOC_TYPES;
  const asked = raw.split(',').map((s) => s.trim().toUpperCase());
  const kept = ALL_DOC_TYPES.filter((t) => asked.includes(t));
  return kept.length > 0 ? kept : ALL_DOC_TYPES;
}

function parseHours(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_HOURS;
  return Math.min(Math.floor(n), MAX_HOURS);
}

function readFields(raw: unknown): ChangeLogChange['fields'] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => ({ field: String(f.field ?? ''), from: f.from ?? null, to: f.to ?? null }))
    .filter((f) => f.field !== '');
}

export const changeLogHandler = async (
  c: Context<{ Bindings: Env; Variables: Variables }>,
) => {
  if (!READ_KEYS.some((k) => hasHouzsPerm(c, k))) {
    return c.json(
      {
        error: 'forbidden',
        message:
          'The change log shows what every colleague changed on every document, '
          + `so it is limited to ${READ_KEYS.join(' or ')}.`,
      },
      403,
    );
  }

  const hours = parseHours(c.req.query('hours'));
  const author = parseAuthor(c.req.query('author'));
  const docTypes = parseDocTypes(c.req.query('docType'));

  const until = new Date();
  const since = new Date(until.getTime() - hours * 3600_000);
  const sinceIso = since.toISOString();

  const sb = c.get('supabase');
  const rows: RawRow[] = [];
  let readStoppedEarly = false;
  const stoppedEarly = (total: number | null | undefined, got: number): boolean =>
    (total ?? got) > got;

  if (docTypes.includes('SO')) {
    let q = sb.from('mfg_so_audit_log')
      .select(
        'id, so_doc_no, action, actor_id, actor_name_snapshot, field_changes, status_snapshot, source, created_at',
        { count: 'exact' },
      )
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(ROW_CAP);
    q = scopeToCompany(q, c);
    const { data, error, count } = await q;
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    const soRows = (data ?? []) as unknown as Array<Record<string, unknown>>;
    readStoppedEarly ||= stoppedEarly(count, soRows.length);
    for (const r of soRows) {
      rows.push({
        id: String(r.id),
        doc_no: String(r.so_doc_no ?? ''),
        doc_type: 'SO',
        entity_id: null,
        action: String(r.action ?? ''),
        actor_id: (r.actor_id as string | null) ?? null,
        actor_name_snapshot: (r.actor_name_snapshot as string | null) ?? null,
        field_changes: r.field_changes,
        status_snapshot: (r.status_snapshot as string | null) ?? null,
        source: (r.source as string | null) ?? null,
        created_at: String(r.created_at),
      });
    }
  }

  const entityTypes = docTypes
    .filter((t): t is keyof typeof ENTITY_DOC_TYPES => t !== 'SO')
    .map((t) => ENTITY_DOC_TYPES[t]);
  if (entityTypes.length > 0) {
    let q = sb.from('entity_audit_log')
      .select(
        'id, entity_type, entity_id, entity_doc_no, action, actor_id, actor_name_snapshot, field_changes, status_snapshot, source, created_at',
        { count: 'exact' },
      )
      .in('entity_type', entityTypes)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(ROW_CAP);
    q = scopeToCompany(q, c);
    const { data, error, count } = await q;
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    const entityRows = (data ?? []) as unknown as Array<Record<string, unknown>>;
    readStoppedEarly ||= stoppedEarly(count, entityRows.length);
    const backToKey = new Map<string, ChangeLogDocType>(
      Object.entries(ENTITY_DOC_TYPES).map(([k, v]) => [v as string, k as ChangeLogDocType]),
    );
    for (const r of entityRows) {
      const key = backToKey.get(String(r.entity_type));
      if (!key) continue;
      rows.push({
        id: String(r.id),
        doc_no: String(r.entity_doc_no ?? r.entity_id ?? ''),
        doc_type: key,
        entity_id: (r.entity_id as string | null) ?? null,
        action: String(r.action ?? ''),
        actor_id: (r.actor_id as string | null) ?? null,
        actor_name_snapshot: (r.actor_name_snapshot as string | null) ?? null,
        field_changes: r.field_changes,
        status_snapshot: (r.status_snapshot as string | null) ?? null,
        source: (r.source as string | null) ?? null,
        created_at: String(r.created_at),
      });
    }
  }

  if (!canViewScmFinance(c)) {
    stripAuditFinance(rows as unknown as Array<Record<string, unknown>>);
  }

  let personRows = 0;
  let machineRows = 0;
  const classified = rows.map((r) => {
    const a = classifyAuditAuthor(r);
    if (a === 'person') personRows++; else machineRows++;
    return { row: r, authorClass: a };
  });

  const kept = author === 'all' ? classified : classified.filter((x) => x.authorClass === author);

  const byDoc = new Map<string, ChangeLogDocument>();
  for (const { row, authorClass } of kept) {
    if (!row.doc_no) continue;
    const key = `${row.doc_type}|${row.doc_no}`;
    let doc = byDoc.get(key);
    if (!doc) {
      doc = {
        docType: row.doc_type,
        docNo: row.doc_no,
        entityId: row.entity_id,
        lastChangeAt: row.created_at,
        changeCount: 0,
        people: [],
        changes: [],
      };
      byDoc.set(key, doc);
    }
    doc.changeCount++;
    if (row.created_at > doc.lastChangeAt) doc.lastChangeAt = row.created_at;
    if (authorClass === 'person' && row.actor_name_snapshot && !doc.people.includes(row.actor_name_snapshot)) {
      doc.people.push(row.actor_name_snapshot);
    }
    doc.changes.push({
      id: row.id,
      at: row.created_at,
      author: authorClass,
      who: row.actor_name_snapshot,
      action: row.action,
      source: row.source,
      status: row.status_snapshot,
      fields: readFields(row.field_changes),
    });
  }

  const documents = [...byDoc.values()].sort((a, b) => (a.lastChangeAt < b.lastChangeAt ? 1 : -1));
  const shown = documents.slice(0, DOC_CAP);
  for (const d of shown) d.changes.sort((a, b) => (a.at < b.at ? 1 : -1));

  const people = new Set<string>();
  for (const { row, authorClass } of classified) {
    if (authorClass === 'person' && row.actor_name_snapshot) people.add(row.actor_name_snapshot);
  }

  return c.json({
    window: { since: sinceIso, until: until.toISOString(), hours },
    filters: { author, docTypes },
    totals: {
      changesByPerson: personRows,
      changesBySystem: machineRows,
      documents: documents.length,
      documentsShown: shown.length,
      people: people.size,
      truncated: readStoppedEarly,
    },
    documents: shown,
  });
};

changeLog.get('/', changeLogHandler);

export default changeLog;
