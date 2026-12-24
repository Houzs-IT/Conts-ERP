import { buildVariantSummary } from '@2990s/shared';
import { authedFetch } from './authed-fetch';

export type SupplierDocLine = {
  item_code: string;
  supplier_sku?: string | null;
  item_group?: string | null;
  variants?: Record<string, unknown> | null;
};

export type SupplierRecord = {
  id?: string;
  code?: string | null;
  name?: string | null;
  contact_person?: string | null;
  phone?: string | null;
  mobile?: string | null;
  fax?: string | null;
  email?: string | null;
  address?: string | null;
  area?: string | null;
  postcode?: string | null;
  state?: string | null;
  country?: string | null;
  attention?: string | null;
  payment_terms?: string | null;
};

const FABRIC_VARIANT_KEYS = ['fabricCode', 'colorCode', 'fabricColor'] as const;

const pickedExtraFabricCodes = (variants: Record<string, unknown>): string[] =>
  Array.isArray(variants.extraFabricCodes)
    ? variants.extraFabricCodes.filter((code): code is string => typeof code === 'string' && code.trim() !== '').map((code) => code.trim())
    : [];

export function fabricCodesOfVariants(variants: Record<string, unknown>): string[] {
  const keyedCodes = FABRIC_VARIANT_KEYS.map((key) => variants[key])
    .filter((code): code is string => typeof code === 'string' && code.trim() !== '')
    .map((code) => code.trim());
  return [...keyedCodes, ...pickedExtraFabricCodes(variants)];
}

export function extraFabricCodesForPrint(
  variants: Record<string, unknown>,
  fabricExtMap: Map<string, string>,
  fabricDescMap: Map<string, string>,
): string[] {
  return pickedExtraFabricCodes(variants).map((code) => {
    const desc = fabricDescMap.get(code);
    const cleanDesc = desc && desc.toLowerCase().startsWith(code.toLowerCase()) ? desc.slice(code.length).trim() : desc;
    const ext = fabricExtMap.get(code);
    return `${code}${cleanDesc ? ` ${cleanDesc}` : ''}${ext && ext !== code ? ` (${ext})` : ''}`;
  });
}

type FabricCatalogRow = {
  fabric_code: string;
  supplier_code: string | null;
  fabric_description: string | null;
};

const FABRIC_CATALOG_TTL_MS = 60_000;
let fabricCatalogCache: { at: number; rows: FabricCatalogRow[] } | null = null;
let fabricCatalogInflight: Promise<FabricCatalogRow[]> | null = null;

async function loadFabricCatalog(): Promise<FabricCatalogRow[]> {
  const fresh =
    fabricCatalogCache && Date.now() - fabricCatalogCache.at < FABRIC_CATALOG_TTL_MS;
  if (fresh) return fabricCatalogCache!.rows;
  if (fabricCatalogInflight) return fabricCatalogInflight;
  fabricCatalogInflight = (async () => {
    try {
      const res = await authedFetch<{ fabrics: FabricCatalogRow[] }>('/fabric-tracking');
      const rows = res.fabrics ?? [];
      fabricCatalogCache = { at: Date.now(), rows };
      return rows;
    } finally {
      fabricCatalogInflight = null;
    }
  })();
  return fabricCatalogInflight;
}

export async function loadFabricSupplierMap(fabricCodes: string[]): Promise<Map<string, string>> {
  const wanted = new Set(fabricCodes.map((c) => c.trim()).filter(Boolean));
  if (wanted.size === 0) return new Map();
  try {
    const rows = await loadFabricCatalog();
    const map = new Map<string, string>();
    for (const f of rows) {
      const sup = (f.supplier_code ?? '').trim();
      if (sup && wanted.has(f.fabric_code)) map.set(f.fabric_code, sup);
    }
    return map;
  } catch {
    return new Map();
  }
}

export async function loadFabricDescriptionMap(fabricCodes: string[]): Promise<Map<string, string>> {
  const wanted = new Set(fabricCodes.map((c) => c.trim()).filter(Boolean));
  if (wanted.size === 0) return new Map();
  try {
    const rows = await loadFabricCatalog();
    const map = new Map<string, string>();
    for (const f of rows) {
      const desc = (f.fabric_description ?? '').trim();
      if (desc && wanted.has(f.fabric_code)) map.set(f.fabric_code, desc);
    }
    return map;
  } catch {
    return new Map();
  }
}

export type SupplierBinding = {
  material_kind: string;
  item_code: string;
  supplier_sku: string | null;
  is_main_supplier: boolean;
};

export function skuMapFromBindings(
  bindings: SupplierBinding[] | null | undefined,
  codes?: string[],
): Map<string, string> {
  const wanted = codes && new Set(codes.map((c) => c.trim()).filter(Boolean));
  const candidates = (bindings ?? [])
    .filter((b) => b.material_kind === 'mfg_product'
      && (!wanted || wanted.has(b.item_code))
      && (b.supplier_sku ?? '').trim() !== '')
    .sort((a, b) => Number(b.is_main_supplier) - Number(a.is_main_supplier));
  const map = new Map<string, string>();
  for (const b of candidates) {
    if (!map.has(b.item_code)) map.set(b.item_code, (b.supplier_sku ?? '').trim());
  }
  return map;
}

export async function loadSupplierSkuMap(
  supplierId: string | null | undefined,
  codes: string[],
): Promise<Map<string, string>> {
  const wanted = codes.map((c) => c.trim()).filter(Boolean);
  if (!supplierId || wanted.length === 0) return new Map();
  try {
    const res = await authedFetch<{ bindings: SupplierBinding[] }>(`/suppliers/${supplierId}`);
    return skuMapFromBindings(res.bindings, wanted);
  } catch {
    return new Map();
  }
}

export function collectFabricCodes(items: SupplierDocLine[]): string[] {
  const codes = new Set<string>();
  for (const it of items) {
    const v = it.variants;
    if (!v || typeof v !== 'object') continue;
    for (const code of fabricCodesOfVariants(v)) codes.add(code);
  }
  return [...codes];
}

export async function loadSupplierRecord(
  supplierId: string | null | undefined,
): Promise<SupplierRecord | null> {
  if (!supplierId) return null;
  try {
    const res = await authedFetch<{ supplier: SupplierRecord | null }>(`/suppliers/${supplierId}`);
    return res.supplier ?? null;
  } catch {
    return null;
  }
}

export async function loadSupplierDocData(
  supplierId: string | null | undefined,
  items: SupplierDocLine[],
): Promise<{
  skuMap: Map<string, string>;
  fabricMap: Map<string, string>;
  fabricDescMap: Map<string, string>;
  supplier: SupplierRecord | null;
}> {
  const missing = items
    .filter((it) => !(it.supplier_sku ?? '').trim())
    .map((it) => it.item_code);
  const fabricCodes = collectFabricCodes(items);
  const [skuMap, fabricMap, fabricDescMap, supplier] = await Promise.all([
    loadSupplierSkuMap(supplierId, missing),
    loadFabricSupplierMap(fabricCodes),
    loadFabricDescriptionMap(fabricCodes),
    loadSupplierRecord(supplierId),
  ]);
  return { skuMap, fabricMap, fabricDescMap, supplier };
}

export function supplierCodeFor(it: SupplierDocLine, skuMap: Map<string, string>): string {
  return (it.supplier_sku ?? '').trim() || skuMap.get(it.item_code) || '—';
}

export function docVariantLine(
  item: { item_group?: string | null; variants?: Record<string, unknown> | null },
  fabricExtMap: Map<string, string>,
  fabricDescMap: Map<string, string>,
  opts?: { labelled?: boolean },
): string {
  const v = item.variants;
  if (!v || typeof v !== 'object') return '';
  let mapped: Record<string, unknown> = v;
  for (const key of FABRIC_VARIANT_KEYS) {
    const raw = v[key];
    if (typeof raw === 'string' && raw.trim()) {
      const code = raw.trim();
      const ext = fabricExtMap.get(code);
      const desc = fabricDescMap.get(code);
      if (ext || desc) {
        if (mapped === v) mapped = { ...v };
        const cleanDesc = desc && desc.toLowerCase().startsWith(code.toLowerCase())
          ? desc.slice(code.length).trim()
          : desc;
        mapped[key] = `${code}${cleanDesc ? ` ${cleanDesc}` : ''}`;
        if (ext && !(mapped as Record<string, unknown>).fabricSupplierCode) {
          (mapped as Record<string, unknown>).fabricSupplierCode = ext;
        }
      }
    }
  }
  const printedExtraFabrics = extraFabricCodesForPrint(v, fabricExtMap, fabricDescMap);
  if (printedExtraFabrics.length > 0) mapped = { ...mapped, extraFabricCodes: printedExtraFabrics };
  return buildVariantSummary(item.item_group ?? null, mapped, opts);
}

export async function loadCustomerFabricMaps(
  items: Array<{ variants?: Record<string, unknown> | null }>,
): Promise<{ ext: Map<string, string>; desc: Map<string, string> }> {
  const set = new Set<string>();
  for (const it of items) {
    const v = it.variants;
    if (!v || typeof v !== 'object') continue;
    for (const code of fabricCodesOfVariants(v)) set.add(code);
  }
  const codes = [...set];
  const [ext, desc] = await Promise.all([loadFabricSupplierMap(codes), loadFabricDescriptionMap(codes)]);
  return { ext, desc };
}
