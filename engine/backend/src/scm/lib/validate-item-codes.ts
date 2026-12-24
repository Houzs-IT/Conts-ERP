import { pgrestInList } from './pgrest-in-list';

export type ValidateResult =
  | { ok: true }
  | { ok: false; unknown: string[]; inactive: string[] };

/**
 * Resolve which of the given itemCodes exist in mfg_products.code, WITHIN one
 * company. Returns { ok: true } when all are catalog members (or none
 * provided), or { ok: false, unknown: [...] } listing every code that doesn't
 * exist.
 *
 * The company predicate has to move in LOCK-STEP with the pricing loaders
 * (loadProductByCode / loadProductsByCodes, mfg-pricing-recompute.ts). Both
 * companies keep their own SKU master, so unscoped this gate admits a code that
 * exists ONLY in the other company — and the now-scoped pricing read then finds
 * nothing for it, prices the line at 0 and rejects the order as pricing_drift.
 * A clean "that item code isn't in this company's catalogue" beats a drift
 * number nobody can act on.
 *
 * companyId is a REQUIRED positional argument even though `null` still
 * degrades to no predicate — the SAME reason scopeToCompanyId states in
 * lib/companyScope.ts: a caller must not be able to get "every company" by
 * saying nothing. This is a REFUSAL gate, so an omitted scope does not fail
 * loudly, it silently admits the other company's SKU. Pass activeCompanyId(c)
 * on a request path; pass an explicit `null` only where the caller genuinely
 * has no company (pre-migration / a test), which now reads as a decision.
 */
export async function validateItemCodes(
  sb: any,
  codes: Array<string | null | undefined>,
  companyId: number | null | undefined,
  opts?: { requireActive?: boolean },
): Promise<ValidateResult> {
  const unique = [...new Set(codes.map((c) => (c ?? '').trim()).filter(Boolean))];
  if (unique.length === 0) return { ok: true };
  let q = sb.from('mfg_products').select('code, status');
  q = unique.some((code) => /["\\]/.test(code))
    ? q.filter('code', 'in', pgrestInList(unique))
    : q.in('code', unique);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q;
  if (error) {
    console.error(`[validate-item-codes] mfg_products read failed (company=${companyId ?? 'unscoped'}):`, (error as { message?: unknown }).message ?? error);
  }
  const rows = ((data ?? []) as Array<{ code: string; status?: string | null }>);
  const found = new Set(rows.map((r) => r.code));
  const unknown = unique.filter((c) => !found.has(c));
  const inactive = opts?.requireActive
    ? unique.filter((c) =>
        found.has(c) && !rows.some((r) => r.code === c && (r.status ?? 'ACTIVE') === 'ACTIVE'))
    : [];
  return unknown.length === 0 && inactive.length === 0
    ? { ok: true }
    : { ok: false, unknown, inactive };
}

export async function catalogCategoriesByCode(
  sb: any,
  codes: Array<string | null | undefined>,
  companyId: number | null | undefined,
): Promise<Map<string, string | null> | null> {
  const unique = [...new Set(codes.map((c) => (c ?? '').trim()).filter(Boolean))];
  const out = new Map<string, string | null>();
  if (unique.length === 0) return out;
  let q = sb.from('mfg_products').select('code, category');
  q = unique.some((code) => /["\\]/.test(code))
    ? q.filter('code', 'in', pgrestInList(unique))
    : q.in('code', unique);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q;
  if (error) return null;
  for (const r of (data ?? []) as Array<{ code: string; category?: string | null }>) {
    if (!out.has(r.code) || out.get(r.code) == null) out.set(r.code, r.category ?? null);
  }
  return out;
}

export const unknownItemCodeResponse = (unknown: string[], inactive: string[] = []) => {
  const parts: string[] = [];
  if (unknown.length > 0) {
    parts.push(
      `Item ${unknown.length === 1 ? 'code is' : 'codes are'} not in the product catalog: ${unknown.join(', ')}.`,
    );
  }
  if (inactive.length > 0) {
    parts.push(
      `Item ${inactive.length === 1 ? 'code is' : 'codes are'} no longer active in the product catalog: ${inactive.join(', ')}.`,
    );
  }
  return {
    error: 'unknown_item_code',
    message: `${parts.join(' ')} Pick from the dropdown — manual codes are not allowed.`,
    unknown,
    ...(inactive.length > 0 ? { inactive } : {}),
  };
};

export type SoLineForFreeTextCheck = {
  itemCode?: unknown;
  description?: unknown;
};

export function findFreeTextSoLines(items: readonly SoLineForFreeTextCheck[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    const code = String(it.itemCode ?? '').trim();
    const desc = String(it.description ?? '').trim();
    if (!code && desc) out.push(desc);
  }
  return out;
}

export const freeTextSoLineResponse = (labels: string[]) => ({
  error: 'so_free_text_line',
  message:
    `${labels.length === 1 ? 'This line is' : 'These lines are'} not in the product catalog: ` +
    `${labels.map((l) => `"${l}"`).join(', ')}. ` +
    `Every Sales Order line must be a catalog SKU — pick the product from the dropdown; free-typed lines cannot be saved.`,
  lines: labels,
});

export async function unknownProductCodeRefusal(
  sb: Parameters<typeof validateItemCodes>[0],
  lines: Array<{ code: unknown; kind?: unknown }>,
  companyId: number | null | undefined,
): Promise<ReturnType<typeof unknownItemCodeResponse> | null> {
  const codes = lines
    .filter((l) => l.kind == null || l.kind === '' || l.kind === 'mfg_product')
    .map((l) => (typeof l.code === 'string' ? l.code : null));
  const check = await validateItemCodes(sb, codes, companyId);
  return check.ok ? null : unknownItemCodeResponse(check.unknown, check.inactive);
}
