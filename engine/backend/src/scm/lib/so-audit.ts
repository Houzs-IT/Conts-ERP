import type { SupabaseClient } from '@supabase/supabase-js';

export type FieldChange = {
  field: string;
  from?: unknown;
  to?: unknown;
};

export type SoAuditAction =
  | 'CREATE'
  | 'UPDATE_DETAILS'
  | 'UPDATE_STATUS'
  | 'ADD_PAYMENT'
  | 'UPDATE_PAYMENT'
  | 'DELETE_PAYMENT'
  | 'ADD_LINE'
  | 'UPDATE_LINE'
  | 'DELETE_LINE';

export async function recordSoAudit(
  sb: SupabaseClient,
  args: {
    docNo: string;
    action: SoAuditAction | string;
    actorId?: string | null;
    actorName?: string | null;
    fieldChanges?: FieldChange[];
    statusSnapshot?: string | null;
    source?: string;
    note?: string;
    paymentId?: string | null;
  },
): Promise<void> {
  try {
    let actorName = args.actorName ?? null;
    if (!actorName && args.actorId) {
      try {
        const { data } = await sb.from('staff').select('name').eq('id', args.actorId).maybeSingle();
        actorName = (data as { name?: string } | null)?.name ?? null;
      } catch {
        /* swallow */
      }
    }

    // Multi-company (migration 0061): mfg_so_audit_log.company_id is NOT NULL.
    // Resolve it from the SO being audited (the audit belongs to that SO's
    // company). Self-contained so no caller has to thread it. Best-effort —
    // if the lookup fails the whole audit write is already swallowed below.
    let companyId: number | null = null;
    try {
      const { data: soRow } = await sb.from('mfg_sales_orders')
        .select('company_id').eq('doc_no', args.docNo).maybeSingle();
      companyId = (soRow as { company_id?: number | null } | null)?.company_id ?? null;
    } catch {
      /* swallow — pre-migration / missing SO leaves company_id off (best-effort). */
    }

    const { error } = await sb.from('mfg_so_audit_log').insert({
      so_doc_no:           args.docNo,
      ...(companyId != null ? { company_id: companyId } : {}),
      action:              args.action,
      actor_id:            args.actorId ?? null,
      actor_name_snapshot: actorName,
      field_changes:       args.fieldChanges ?? [],
      status_snapshot:     args.statusSnapshot ?? null,
      source:              args.source ?? 'web',
      note:                args.note ?? null,
      ...(args.paymentId ? { payment_id: args.paymentId } : {}),
    });
    if (error) {
      if ((sb as unknown as { __atomicCommand?: boolean }).__atomicCommand === true) {
        throw new Error(`SO audit insert failed: ${error.message}`);
      }
      // eslint-disable-next-line no-console
      console.error('[so-audit] insert failed (non-fatal):', args.docNo, args.action, error.message);
    }
  } catch (e) {
    if ((sb as unknown as { __atomicCommand?: boolean }).__atomicCommand === true) throw e;
    // eslint-disable-next-line no-console
    console.error('[so-audit] unexpected error (non-fatal):', args.docNo, args.action, e);
  }
}

export function diffFields(
  before: Record<string, unknown>,
  patchCamel: Record<string, unknown>,
  aliases: Array<[camel: string, snake: string]>,
): FieldChange[] {
  const out: FieldChange[] = [];
  for (const [camel, snake] of aliases) {
    if (patchCamel[camel] === undefined) continue;
    const fromVal = before[snake];
    const toVal = patchCamel[camel];
    const a = fromVal == null ? '' : String(fromVal);
    const b = toVal == null ? '' : String(toVal);
    if (a !== b) out.push({ field: camel, from: fromVal ?? null, to: toVal ?? null });
  }
  return out;
}
