import { AC_ITEM_MASTER_TSV } from './autocount-item-master';
import { resolveAcItemCode } from './autocount-item-code';
import { splitSofaCode } from './autocount-sofa-collapse';

export type AcBookItem = { description: string; itemGroup: string; baseUom: string };

let index: Map<string, AcBookItem> | null = null;

export function acBookItemIndex(): Map<string, AcBookItem> {
  if (index) return index;
  const out = new Map<string, AcBookItem>();
  for (const line of AC_ITEM_MASTER_TSV.split('\n')) {
    const f = line.split('\t');
    if (f.length !== 4 || !f[0]) continue;
    out.set(f[0].trim().toUpperCase(), { description: f[1]!, itemGroup: f[2]!, baseUom: f[3]! });
  }
  index = out;
  return out;
}

const up = (v: string | null | undefined): string => String(v ?? '').trim().toUpperCase();
const tidy = (v: string | null | undefined): string | null => String(v ?? '').trim() || null;

export type BookLineItem = {
  itemCode: string | null;
  resolved: boolean;
  inBook: boolean;
  description: string | null;
  itemGroup: string | null;
  uom: string | null;
};

export function bookLineItem(
  erp: {
    itemCode: string | null | undefined;
    description: string | null | undefined;
    category: string | null | undefined;
    uom: string | null | undefined;
  },
  supplierCode: string | null,
  opts: { bindings?: Map<string, string> | null } = {},
): BookLineItem {
  const code = String(erp.itemCode ?? '').trim();
  const r = code ? resolveAcItemCode(code, { supplierCode, bindings: opts.bindings ?? null }) : null;
  const acCode = r && r.ok ? r.acItemCode : null;
  let book = acCode ? acBookItemIndex().get(up(acCode)) : undefined;
  if (!book && code && opts.bindings) {
    const unbound = resolveAcItemCode(code, { supplierCode });
    if (unbound.ok) book = acBookItemIndex().get(up(unbound.acItemCode));
  }
  const piece = code ? splitSofaCode(code) : null;
  if (piece && book?.itemGroup.toUpperCase() === 'OTHER') book = undefined;
  if (piece && !book) {
    const set = resolveAcItemCode(`${piece.model}-1S`, { supplierCode, bindings: opts.bindings ?? null });
    const setItem = set.ok ? acBookItemIndex().get(up(set.acItemCode)) : undefined;
    if (setItem?.itemGroup.toUpperCase() === 'SOFA') book = setItem;
  }
  return {
    itemCode: acCode ?? (code || null),
    resolved: acCode !== null,
    inBook: book !== undefined,
    description: tidy(book?.description) ?? tidy(erp.description),
    itemGroup: tidy(book?.itemGroup) ?? (up(erp.category) || null),
    uom: tidy(book?.baseUom) ?? (up(erp.uom) || null),
  };
}
