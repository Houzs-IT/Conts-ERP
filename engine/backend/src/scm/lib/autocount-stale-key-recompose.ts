import type { SupabaseClient } from '@supabase/supabase-js';
import type { AcDocType } from '../../services/autocount-writeback';
import { REQUEUE_NOTE_PREFIX, isRequeuedNote } from './autocount-outbox-status';
import type { HeldEditEnqueue } from './autocount-held-edit-resend';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the client type autocount-outbox.ts hands in (its own Sb)
type Sb = SupabaseClient<any, any, any>;

/**
 * The account book's words when a keyed edit names a line the book no longer
 * holds under that key: `line <DtlKey> not found on <docNo>`
 * (AcSyncService.cs:3729). The DtlKey is the only reliable thing in it — the
 * DocNo there is the BOOK number, and the key alone decides everything below.
 */
export function refusedDtlKey(lastError: string | null | undefined): number | null {
  const text = lastError ?? '';
  if (isRequeuedNote(text)) return null;
  const m = text.match(/line (\d+) not found on /);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const isStaleKeyRefusal = (lastError: string | null | undefined): boolean =>
  refusedDtlKey(lastError) != null;

export type LiveLineKeys = (docType: AcDocType, docNo: string, docId: string | null) => Promise<Set<number>>;

export async function liveLineKeys(
  sb: Sb,
  docType: AcDocType,
  docNo: string,
  docId: string | null,
): Promise<Set<number>> {
  const q = docType === 'SO'
    ? sb.from('mfg_sales_order_items').select('linked_ac_dtlkey').eq('doc_no', docNo)
    : sb.from('purchase_order_items').select('linked_ac_dtlkey').eq('purchase_order_id', String(docId ?? docNo));
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const out = new Set<number>();
  for (const r of (data as Array<{ linked_ac_dtlkey: unknown }> | null) ?? []) {
    const n = r.linked_ac_dtlkey == null ? NaN : Number(r.linked_ac_dtlkey);
    if (Number.isFinite(n) && n > 0) out.add(n);
  }
  return out;
}

export type StaleKeyOutcome =
  | { kind: 'none' }
  /** The ERP still carries the refused key: the account book lost the line, not
   *  the ERP. Leave it failing for a person. */
  | { kind: 'office_changed'; key: number }
  | { kind: 'queued'; key: number };

type EditRow = { id: string; status: string; created_at: string };

export async function recomposeStaleKeyedEdit(
  sb: Sb,
  failed: {
    id: string;
    company_id: number;
    doc_type: AcDocType;
    doc_no: string | null;
    doc_id: string | null;
    op: string;
    last_error: string | null;
  },
  enqueue: HeldEditEnqueue,
  liveKeys: LiveLineKeys,
): Promise<StaleKeyOutcome> {
  if (failed.op !== 'edit' || !failed.doc_no) return { kind: 'none' };
  if (failed.doc_type !== 'SO' && failed.doc_type !== 'PO') return { kind: 'none' };
  const key = refusedDtlKey(failed.last_error);
  if (key == null) return { kind: 'none' };
  const docId = failed.doc_id ?? null;
  if (failed.doc_type === 'PO' && !docId) return { kind: 'none' };

  let live: Set<number>;
  try {
    live = await liveKeys(failed.doc_type, failed.doc_no, docId);
  } catch {
    return { kind: 'none' };
  }
  if (live.has(key)) return { kind: 'office_changed', key };

  try {
    const { data, error } = await sb.from('autocount_outbox')
      .select('id, status, created_at')
      .eq('company_id', failed.company_id)
      .eq('doc_type', failed.doc_type)
      .eq('doc_no', failed.doc_no)
      .eq('op', 'edit')
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) return { kind: 'none' };
    const edits = (data as EditRow[] | null) ?? [];
    const me = edits.find((r) => r.id === failed.id);
    if (!me) return { kind: 'none' };
    const newerLiveEdit = edits.some(
      (r) => r.id !== failed.id && r.created_at > me.created_at && (r.status === 'pending' || r.status === 'sent'),
    );
    if (newerLiveEdit) return { kind: 'none' };
  } catch {
    return { kind: 'none' };
  }

  const queued = await enqueue({
    companyId: failed.company_id,
    docType: failed.doc_type,
    docNo: failed.doc_no,
    docId,
    createdBy: null,
  });
  return queued ? { kind: 'queued', key } : { kind: 'none' };
}

export function staleKeyReplacedNote(key: number, at: Date = new Date()): string {
  return `${REQUEUE_NOTE_PREFIX} ${at.toISOString()} -> re-composed with the current line keys after a rebuild retired line ${key}] `;
}
