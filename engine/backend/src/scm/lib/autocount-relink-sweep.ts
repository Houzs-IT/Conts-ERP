import type { Env } from '../env';
import { getSupabaseService } from '../../db/supabase';
import { callAcRead } from '../../services/autocount-host-read';
import { planLineRelink, type BookLine, type ErpLineForRelink } from './autocount-relink-lines';
import { classifyAcSkip } from './autocount-outbox-status';
import { DOWNSTREAM } from './autocount-convert-lines';
import { enqueueEdit, bindingsFor } from './autocount-outbox';
import { resolveAcItemCode } from '../../services/autocount-item-code';

type Sb = ReturnType<typeof getSupabaseService>;

type SweepDocType = keyof typeof DOWNSTREAM;
const SWEEP_TYPES = Object.keys(DOWNSTREAM) as SweepDocType[];

export const RELINK_SWEEP_KEY = 'scm.autocount_relink_sweep';

export const RELINK_SWEEP_RUN_KEY = 'scm.autocount_relink_sweep_last_run';

const RUN_DOCS_KEPT = 25;

export async function recordSweepRun(sb: Sb, summary: SweepSummary): Promise<void> {
  try {
    const value = JSON.stringify({
      at: new Date().toISOString(),
      mode: summary.mode,
      scanned: summary.scanned,
      linesStamped: summary.linesStamped,
      docsEnqueued: summary.docsEnqueued,
      docs: summary.docs.slice(0, RUN_DOCS_KEPT).map((d) => ({
        docType: d.docType,
        bookDocNo: d.bookDocNo,
        keylessBefore: d.keylessBefore,
        stamped: d.stamped,
        wouldStamp: d.wouldStamp,
        enqueued: d.enqueued,
        wouldEnqueue: d.wouldEnqueue,
        refused: d.refused,
        skipped: d.skipped ?? null,
      })),
    });
    await sb.from('app_config').upsert(
      { key: RELINK_SWEEP_RUN_KEY, value, description: 'Last AutoCount relink sweep run (read-only report)' },
      { onConflict: 'key' },
    );
  } catch {
    /* Reporting must not break the repair. */
  }
}

export type SweepMode = 'off' | 'plan' | 'apply';

export async function readRelinkSweepMode(sb: Sb): Promise<SweepMode> {
  try {
    const { data, error } = await sb
      .from('app_config')
      .select('value')
      .eq('key', RELINK_SWEEP_KEY)
      .maybeSingle();
    if (error) return 'off';
    const v = String((data as { value?: string } | null)?.value ?? '').trim().toLowerCase();
    return v === 'apply' ? 'apply' : v === 'plan' ? 'plan' : 'off';
  } catch {
    return 'off';
  }
}

export interface SweepDocResult {
  companyId: number;
  docType: SweepDocType;
  docId: string;
  bookDocNo: string;
  keylessBefore: number;
  stamped: number;
  wouldStamp: number;
  refused: string[];
  enqueued: boolean;
  wouldEnqueue: boolean;
  skipped?: string;
}

export interface SweepSummary {
  mode: SweepMode;
  scanned: number;
  linesStamped: number;
  docsEnqueued: number;
  docs: SweepDocResult[];
}

const LIMIT = 25;

export async function relinkHeldBackSweep(env: Env): Promise<SweepSummary> {
  const sb = getSupabaseService(env);
  const mode = await readRelinkSweepMode(sb);
  if (mode === 'off') return { mode, scanned: 0, linesStamped: 0, docsEnqueued: 0, docs: [] };

  const { data: rows, error } = await sb
    .from('autocount_outbox')
    .select('id, company_id, doc_type, doc_id, doc_no, last_error, created_at')
    .in('doc_type', SWEEP_TYPES as unknown as string[])
    .eq('status', 'skipped')
    .is('archived_at', null)
    .not('doc_id', 'is', null)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) {
    const summary: SweepSummary = { mode, scanned: 0, linesStamped: 0, docsEnqueued: 0, docs: [] };
    await recordSweepRun(sb, { ...summary, docs: [{
      companyId: 0, docType: 'GR' as SweepDocType, docId: '', bookDocNo: '',
      keylessBefore: 0, stamped: 0, wouldStamp: 0, refused: [], enqueued: false,
      wouldEnqueue: false, skipped: `candidate read failed: ${error.message}`,
    }] });
    return summary;
  }

  const seen = new Set<string>();
  const targets: Array<{ companyId: number; docType: SweepDocType; docId: string }> = [];
  for (const r of rows as Array<Record<string, unknown>>) {
    if (classifyAcSkip(r.last_error as string | null).kind !== 'keyless-line') continue;
    const companyId = Number(r.company_id);
    const docType = String(r.doc_type).toUpperCase() as SweepDocType;
    const docId = String(r.doc_id ?? '');
    if (!docId || !SWEEP_TYPES.includes(docType) || !Number.isFinite(companyId)) continue;
    const k = `${companyId}:${docType}:${docId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    targets.push({ companyId, docType, docId });
    if (targets.length >= LIMIT) break;
  }

  const docs: SweepDocResult[] = [];
  let linesStamped = 0;
  let docsEnqueued = 0;

  for (const t of targets) {
    const res = await relinkOneHeldBackDoc(sb, env, mode, t);
    docs.push(res);
    linesStamped += res.stamped;
    if (res.enqueued) docsEnqueued += 1;
  }

  const summary: SweepSummary = { mode, scanned: targets.length, linesStamped, docsEnqueued, docs };
  await recordSweepRun(sb, summary);
  return summary;
}

async function relinkOneHeldBackDoc(
  sb: Sb,
  env: Env,
  mode: SweepMode,
  t: { companyId: number; docType: SweepDocType; docId: string },
): Promise<SweepDocResult> {
  const spec = DOWNSTREAM[t.docType];
  const base: SweepDocResult = {
    companyId: t.companyId, docType: t.docType, docId: t.docId, bookDocNo: '',
    keylessBefore: 0, stamped: 0, wouldStamp: 0, refused: [], enqueued: false, wouldEnqueue: false,
  };

  /* OURS, and in the book. The company predicate is the whole tenant boundary on
     the service client, and linked_ac_docno is the book number /doc-read needs;
     a document with none never reached AutoCount, so there is nothing to match. */
  const { data: header, error: hErr } = await sb
    .from(spec.table)
    .select('id, linked_ac_docno')
    .eq('id', t.docId)
    .eq('company_id', t.companyId)
    .maybeSingle();
  if (hErr) return { ...base, skipped: `header read failed: ${hErr.message}` };
  if (!header) return { ...base, skipped: 'document not found for this company' };
  const bookDocNo = (header as { linked_ac_docno?: string | null }).linked_ac_docno ?? '';
  if (!bookDocNo) return { ...base, skipped: 'no linked_ac_docno — the document is not in the account book' };

  const read = await callAcRead(env, 'doc_read', { DocType: t.docType, DocNo: bookDocNo });
  if (!read.ok) return { ...base, bookDocNo, skipped: `account book unreadable: ${read.error ?? 'unknown'}` };
  const body = read.body as { lines?: BookLine[] };
  const bookLines = Array.isArray(body.lines) ? body.lines : [];

  const { data: lineRows, error: lErr } = await sb
    .from(spec.itemTable)
    .select('id, item_code, description2, linked_ac_dtlkey')
    .eq(spec.itemFk, t.docId);
  if (lErr) return { ...base, bookDocNo, skipped: `line read failed: ${lErr.message}` };

  const rowsIn = lineRows as Array<Record<string, unknown>>;
  const bindings = await bindingsFor(
    sb, t.companyId, rowsIn.map((r) => String(r.item_code ?? '')),
  ).catch(() => new Map<string, string>());
  const erpLines: ErpLineForRelink[] = rowsIn.map((r) => {
    const own = (r.item_code as string | null) ?? null;
    const res = own ? resolveAcItemCode(own, { bindings }) : null;
    return {
      id: String(r.id),
      acItemCode: res?.ok ? res.acItemCode : own,
      desc2: (r.description2 as string | null) ?? null,
      dtlKey: r.linked_ac_dtlkey == null ? null : Number(r.linked_ac_dtlkey),
    };
  });
  const keylessBefore = erpLines.filter((l) => !(Number.isFinite(Number(l.dtlKey)) && Number(l.dtlKey) > 0)).length;

  const plan = planLineRelink({ bookLines, erpLines });

  let stamped = 0;
  if (mode === 'apply') {
    for (const a of plan.assign) {
      const { error: uErr } = await sb
        .from(spec.itemTable)
        .update({ linked_ac_dtlkey: a.dtlKey })
        .eq('id', a.id)
        .eq('company_id', t.companyId)
        .is('linked_ac_dtlkey', null);
      if (!uErr) stamped += 1;
      else plan.refused.push(`${a.itemCode}: ${uErr.message}`);
    }
  }

  const progressed = mode === 'apply' ? stamped : plan.assign.length;
  const keylessAfter = keylessBefore - progressed;
  const completesKeying = progressed > 0 && keylessAfter === 0;

  const absentIds = plan.absent.map((a) => a.id);
  const declaresNew = absentIds.length > 0
    && progressed > 0
    && keylessAfter === absentIds.length
    && plan.refused.length === absentIds.length;

  let enqueued = false;
  if ((completesKeying || declaresNew) && mode === 'apply') {
    enqueued = await enqueueEdit(sb, {
      companyId: t.companyId,
      docType: t.docType,
      docId: t.docId,
      ...(declaresNew ? { newLineIds: absentIds } : {}),
    });
  }

  return {
    ...base,
    bookDocNo,
    keylessBefore,
    stamped,
    wouldStamp: mode === 'plan' ? plan.assign.length : 0,
    refused: plan.refused,
    enqueued,
    wouldEnqueue: (completesKeying || declaresNew) && mode === 'plan',
  };
}
