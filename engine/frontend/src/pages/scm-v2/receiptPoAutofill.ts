/* Issue PO from a petty cash receipt — auto-fill (finance, 11 Dec 2026: "possible to auto fill the details?").
   A receipt only carries the shop's name and free-text lines, so the PO's creditor and each line's product are
   guessed by name. A guess is taken only when it is the one clear best match; anything unclear stays blank for
   finance to pick, so a wrong product is never filled in silently. */

const WORD = /[a-z0-9]+(?:[x.][0-9]+)*/g;
/** Words that say nothing about which shop or product it is. */
const NOISE = new Set(['sdn', 'bhd', 'enterprise', 'ent', 'trading', 'plt', 'co', 'and', 'the', 'of', 'for', 'pcs', 'pc', 'box', 'boxes', 'unit', 'units', 'set', 'sets', 'nos']);

export const words = (s: string | null | undefined): string[] =>
  [...new Set((s ?? '').toLowerCase().match(WORD) ?? [])].filter((w) => !NOISE.has(w) && !/^\d+$/.test(w)).map((w) => (w.length > 3 && /[a-z]s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w));

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The creditor whose name is the receipt's shop: the same name (ignoring case, spaces, "Sdn Bhd"), else the only
 *  creditor sharing all of the shop's words. */
export function matchSupplier<S extends { id: string; name: string; code: string }>(vendorName: string | null | undefined, suppliers: readonly S[]): S | null {
  const v = words(vendorName);
  if (v.length === 0) return null;
  const key = v.join('');
  const same = suppliers.filter((s) => words(s.name).join('') === key || squash(s.code) === key);
  if (same.length === 1) return same[0] ?? null;
  if (same.length > 1) return null;
  const all = suppliers.filter((s) => { const n = new Set(words(s.name)); return v.every((w) => n.has(w)); });
  return all.length === 1 ? all[0] ?? null : null;
}

/** The creditor's product a receipt line describes: its item code or supplier SKU written in the line, else the
 *  product sharing the most words with the line (at least two, or its only word), when no other product ties. */
export function matchBinding<B extends { item_code: string; supplier_sku: string; material_name: string }>(description: string | null | undefined, bindings: readonly B[]): B | null {
  const d = squash(description ?? '');
  if (!d) return null;
  const coded = bindings.filter((b) => [b.item_code, b.supplier_sku].some((c) => squash(c).length >= 4 && d.includes(squash(c))));
  if (coded.length === 1) return coded[0] ?? null;
  const dw = new Set(words(description));
  let best: B | null = null; let bestScore = 0; let tie = false;
  for (const b of bindings) {
    const bw = words(b.material_name);
    const score = bw.filter((w) => dw.has(w)).length;
    const enough = score >= 2 || (score === 1 && bw.length === 1);
    if (!enough) continue;
    if (score > bestScore) { best = b; bestScore = score; tie = false; } else if (score === bestScore) tie = true;
  }
  return tie ? null : best;
}

/** A product of the whole SKU Master the line describes, by the same rule (item code in the line, else a clear best
 *  match by name): the second way, for a shop with no products linked. */
export function matchProduct<P extends { code: string; name: string }>(description: string | null | undefined, products: readonly P[]): P | null {
  const hit = matchBinding(description, products.map((p) => ({ item_code: p.code, supplier_sku: '', material_name: p.name, p })));
  return hit ? hit.p : null;
}

/** The purchase location finance last used for a PO from this float's receipts. */
const LOC_KEY = (floatId: string) => `conts.poFromReceipt.location.${floatId}`;
export function rememberedLocation(floatId: string | null | undefined): string | null {
  if (!floatId) return null;
  try { return localStorage.getItem(LOC_KEY(floatId)); } catch { return null; }
}
export function rememberLocation(floatId: string | null | undefined, locationId: string): void {
  if (!floatId || !locationId) return;
  try { localStorage.setItem(LOC_KEY(floatId), locationId); } catch { /* storage full or blocked: finance picks it next time */ }
}
