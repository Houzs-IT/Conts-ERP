import { diffFields, recordEntityAudit, type AuditActor } from './entity-audit';
import { scopeToCompanyId } from './companyScope';

export const SUPPLIER_DATE_SLOT_COL = {
  2: 'supplier_delivery_date_2',
  3: 'supplier_delivery_date_3',
  4: 'supplier_delivery_date_4',
} as const;
export type SupplierDateSlot = keyof typeof SUPPLIER_DATE_SLOT_COL;

const dayOrRaw = (v: unknown): unknown => (v instanceof Date ? v.toISOString().slice(0, 10) : v);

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
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { companyId, poId, before, slot, date, applyToLines, actor, note } = args;
  const col = SUPPLIER_DATE_SLOT_COL[slot];

  const { error } = await scopeToCompanyId(
    sb.from('production_orders').update({ [col]: date, updated_at: new Date().toISOString() }).eq('id', poId),
    companyId,
  );
  if (error) return { ok: false, reason: error.message };

  if (applyToLines) {
    const { error: lineErr } = await scopeToCompanyId(
      sb.from('production_order_items').update({ [col]: date }).eq('production_order_id', poId),
      companyId,
    );
    if (lineErr) return { ok: false, reason: `Header updated but lines failed: ${lineErr.message}` };
  }

  const camel = `supplierDeliveryDate${slot}`;
  await recordEntityAudit(sb, {
    entityType: 'PRODUCTION_ORDER',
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
