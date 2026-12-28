import type { SupabaseClient } from '@supabase/supabase-js';
import { isFeedEnabled } from './venture-portal-feed-flag';
import { scopeToCompanyIdOrOpen } from './companyScope';
import { parseVpBrands, vpBrandAsk, vpBrandOptions, type VpBrandAsk } from './vp-brand';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this tree
type ScmClient = SupabaseClient<any, any, any>;

export type VpBrandDb = {
  prepare(sql: string): {
    bind(...vals: unknown[]): { all<T>(): Promise<{ results?: T[] }> };
  };
};

export const VP_BRANDS_KEY = 'vp.brands';

export async function loadVpBrandOptions(deps: { sb: ScmClient; db: VpBrandDb; companySql: string }): Promise<string[]> {
  const [{ data: setting }, rows] = await Promise.all([
    deps.sb.from('sync_config').select('v').eq('k', VP_BRANDS_KEY).maybeSingle(),
    deps.db
      .prepare(`SELECT name FROM project_brands WHERE active = 1${deps.companySql} ORDER BY sort_order, name`)
      .bind()
      .all<{ name: string | null }>(),
  ]);
  return vpBrandOptions(
    (rows.results ?? []).map((r) => String(r.name ?? '')),
    parseVpBrands((setting as { v?: string | null } | null)?.v ?? null),
  );
}

export async function loadVpBrandAsk(deps: {
  sb: ScmClient;
  db: VpBrandDb;
  companyId: number | null;
  companySql: string;
  docNo: string;
}): Promise<VpBrandAsk | null> {
  try {
    const { data, error } = await scopeToCompanyIdOrOpen(
      deps.sb
        .from('mfg_sales_orders')
        .select('company_id, status, branding, vp_brand, project_id')
        .eq('doc_no', deps.docNo),
      deps.companyId,
    ).maybeSingle();
    if (error || !data) return null;
    const so = data as {
      company_id: number | null;
      status: string | null;
      branding: string | null;
      vp_brand: string | null;
      project_id: number | null;
    };
    if (String(so.status ?? '').toUpperCase() === 'DRAFT') return null;
    if (!(await isFeedEnabled(deps.sb, so.company_id ?? null))) return null;

    const { data: lineRows, error: lineError } = await deps.sb
      .from('mfg_sales_order_items')
      .select('branding, cancelled')
      .eq('doc_no', deps.docNo);
    if (lineError) return null;
    const lineBrandings = ((lineRows ?? []) as { branding: string | null; cancelled: boolean | null }[])
      .filter((l) => l.cancelled !== true)
      .map((l) => l.branding);

    const options = await loadVpBrandOptions(deps);
    let boothBrand: string | null = null;
    if (so.project_id != null) {
      const booth = await deps.db
        .prepare(`SELECT brand FROM projects WHERE id = ?${deps.companySql}`)
        .bind(so.project_id)
        .all<{ brand: string | null }>();
      boothBrand = booth.results?.[0]?.brand ?? null;
    }
    return vpBrandAsk({ branding: so.branding, lineBrandings, current: so.vp_brand, boothBrand, options });
  } catch {
    return null;
  }
}
