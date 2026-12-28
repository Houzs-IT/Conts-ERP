import { readMfgProductBindings } from './supplier-bindings';

type Sb = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * This supplier's own code for `itemCode`, or `null` when the item has no
 * binding to that supplier (or the binding carries no code).
 *
 * `companyId` is REQUIRED: the binding table is per company, and a caller that
 * forgot it would silently read another tenant's code. Pass `null` only when the
 * document genuinely has no company.
 *
 * Throws on a failed read — a caller rewriting a PO line must not guess.
 */
export async function supplierSkuFor(
  sb: Sb,
  args: { supplierId: string | null; itemCode: string; companyId: number | null },
): Promise<string | null> {
  const code = args.itemCode.trim();
  if (!args.supplierId || !code) return null;
  const { data, error } = await readMfgProductBindings<{ item_code: string; supplier_sku: string | null }>(sb, {
    codes: [code],
    companyId: args.companyId,
    supplierId: args.supplierId,
    select: 'item_code, supplier_sku, is_main_supplier',
  });
  if (error) throw new Error(`supplier code lookup failed for ${code}: ${error.message}`);
  const row = data.find((b) => b.item_code === code);
  const sku = String(row?.supplier_sku ?? '').trim();
  return sku || null;
}
