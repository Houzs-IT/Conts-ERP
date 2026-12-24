import { scopeToCompany } from './companyScope';
import { pgrestIn } from './pgrest-in-list';

export type SizeSkuRow = {
  code: string;
  name: string | null;
  model_id: string | null;
  base_model: string | null;
  category: string | null;
  size_code: string | null;
};

const siblingKey = (r: SizeSkuRow): string | null => {
  if (r.model_id) return `m:${r.model_id}`;
  if (r.base_model && r.category) return `b:${r.base_model}\0${r.category}`;
  return null;
};

export const correctedSizeDescription = (
  itemCode: string,
  description: string | null | undefined,
  byCode: Map<string, SizeSkuRow>,
): string | null => {
  const own = byCode.get(itemCode.trim());
  const correct = (own?.name ?? '').trim();
  if (!own || !(own.size_code ?? '').trim() || !correct) return null;

  const given = (description ?? '').trim();
  if (!given || given === correct) return null;

  const key = siblingKey(own);
  if (!key) return null;

  for (const row of byCode.values()) {
    if (row.code === own.code || siblingKey(row) !== key) continue;
    if ((row.name ?? '').trim() === given) return correct;
  }
  return null;
};

const SIZE_SKU_COLS = 'code, name, model_id, base_model, category, size_code';

export const loadSizeSkuMap = async (
  sb: any,
  itemCodes: string[],
  c: any,
): Promise<Map<string, SizeSkuRow>> => {
  const codes = [...new Set(itemCodes.map((s) => (s ?? '').trim()).filter(Boolean))];
  const byCode = new Map<string, SizeSkuRow>();
  if (codes.length === 0) return byCode;
  try {
    const { data: own, error: ownErr } = await scopeToCompany(
      pgrestIn(sb.from('mfg_products').select(SIZE_SKU_COLS), 'code', codes),
      c,
    );
    if (ownErr) {
      // eslint-disable-next-line no-console
      console.error('[loadSizeSkuMap] mfg_products by-code read failed:', (ownErr as { message?: unknown }).message ?? ownErr);
    }
    const ownRows = (own ?? []) as SizeSkuRow[];
    for (const r of ownRows) byCode.set(r.code, r);

    const sized = ownRows.filter((r) => (r.size_code ?? '').trim());
    const modelIds = [...new Set(sized.map((r) => r.model_id).filter((m): m is string => Boolean(m)))];
    const baseModels = [...new Set(
      sized.filter((r) => !r.model_id).map((r) => r.base_model).filter((b): b is string => Boolean(b)),
    )];
    const reads = [
      modelIds.length > 0
        ? scopeToCompany(sb.from('mfg_products').select(SIZE_SKU_COLS).in('model_id', modelIds), c)
        : null,
      baseModels.length > 0
        ? scopeToCompany(sb.from('mfg_products').select(SIZE_SKU_COLS).in('base_model', baseModels), c)
        : null,
    ].filter(Boolean);
    for (const res of await Promise.all(reads)) {
      for (const r of ((res as { data?: SizeSkuRow[] } | null)?.data ?? [])) {
        if (!byCode.has(r.code)) byCode.set(r.code, r);
      }
    }
  } catch {
    return byCode;
  }
  return byCode;
};
