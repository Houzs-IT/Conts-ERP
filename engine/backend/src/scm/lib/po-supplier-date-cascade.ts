import { diffFields, recordEntityAudit, type AuditActor } from './entity-audit';
import { scopeToCompanyId } from './companyScope';

export const SUPPLIER_DATE_SLOT_COL = {
  2: 'supplier_delivery_date_2',
  3: 'supplier_delivery_date_3',
  4: 'supplier_delivery_date_4',
} as const;
export type SupplierDateSlot = keyof typeof SUPPLIER_DATE_SLOT_COL;

const dayOrRaw = (v: unknown): unknown => (v instanceof Date ? v.toISOString().slice(0, 10) : v);
const dayOf = (v: unknown): string => (v == null || v === '' ? '' : String(dayOrRaw(v)).slice(0, 10));

export function recordedSupplierDate(header: Record<string, unknown>, slot: SupplierDateSlot): string | null {
  return dayOf(header[SUPPLIER_DATE_SLOT_COL[slot]]) || null;
}

export function supplierDatePatchGate(before: Record<string, unknown>, updates: Record<string, unknown>) {
  const slots = ([2, 3, 4] as const).filter((s) => SUPPLIER_DATE_SLOT_COL[s] in updates);
  const was = (s: SupplierDateSlot) => dayOf(before[SUPPLIER_DATE_SLOT_COL[s]]);
  const now = (s: SupplierDateSlot) => dayOf(updates[SUPPLIER_DATE_SLOT_COL[s]]);
  const changed = slots.filter((s) => was(s) !== '' && now(s) !== was(s));
  const fill = slots.filter((s) => was(s) === '' && now(s) !== '').map((s) => SUPPLIER_DATE_SLOT_COL[s]);
  return {
    refusal: changed.length === 0 ? null : {
      error: 'supplier_date_recorded', slots: changed,
      reason: `Supplier Date ${changed.join(', ')} already recorded; it cannot be changed. Record the next empty date instead.`,
    },
    fill,
    raced: { error: 'supplier_date_recorded', slots: fill, reason: 'Someone else recorded that Supplier Date just now. Reload and try again.' },
    onlyIfEmpty: <T extends { is: (c: string, v: null) => T }>(q: T): T => fill.reduce((acc, col) => acc.is(col, null), q),
  };
}

export async function cascadePoSupplierDate(
  sb: any,
  args: {
    companyId: number;
    poId: string;
    before: Record<string, unknown>;
    slot: SupplierDateSlot;
    date: string | null;
    applyToLines: boolean;
    actor: AuditActor | null;
    note: string | null;
    requireEmpty: boolean;
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { companyId, poId, before, slot, date, applyToLines, actor, note, requireEmpty } = args;
  const col = SUPPLIER_DATE_SLOT_COL[slot];

  let q = sb.from('purchase_orders').update({ [col]: date, updated_at: new Date().toISOString() }).eq('id', poId);
  if (requireEmpty) q = q.is(col, null);
  const { data: hit, error } = await scopeToCompanyId(q, companyId).select('id').maybeSingle();
  if (error) return { ok: false, reason: error.message };
  if (requireEmpty && !hit) return { ok: false, reason: `Supplier Date ${slot} was recorded by someone else just now.` };

  if (applyToLines) {
    const { error: lineErr } = await scopeToCompanyId(
      sb.from('purchase_order_items').update({ [col]: date }).eq('purchase_order_id', poId),
      companyId,
    );
    if (lineErr) return { ok: false, reason: `Header updated but lines failed: ${lineErr.message}` };
  }

  const camel = `supplierDeliveryDate${slot}`;
  await recordEntityAudit(sb, {
    entityType: 'PURCHASE_ORDER',
    entityId: poId,
    entityDocNo: (before.po_number as string | null) ?? null,
    action: 'UPDATE',
    actor,
    companyId: (before.company_id as number | null) ?? companyId,
    statusSnapshot: (before.status as string | null) ?? null,
    ...(note ? { note } : {}),
    fieldChanges: diffFields({ [col]: dayOrRaw(before[col]) }, { [camel]: date }, [[camel, col]]),
  });
  return { ok: true };
}
