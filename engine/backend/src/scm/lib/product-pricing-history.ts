import { todayMyt } from './my-time';

export async function resolveSellPriceSenAsOf(
  sb: any,
  companyId: number,
  itemCode: string,
  asOf: string = todayMyt(),
): Promise<number | null> {
  const code = (itemCode ?? '').trim();
  if (!code || !Number.isInteger(companyId) || companyId <= 0) return null;
  const { data } = await sb
    .from('mfg_product_price_history')
    .select('sell_price_sen')
    .eq('company_id', companyId)
    .eq('item_code', code)
    .lte('effective_from', asOf)
    .order('effective_from', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const v = (data as { sell_price_sen?: number | null } | null)?.sell_price_sen;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export async function resolvePendingSellPriceAfter(
  sb: any,
  companyId: number,
  itemCode: string,
  asOf: string = todayMyt(),
): Promise<{ sellPriceSen: number; effectiveFrom: string } | null> {
  const code = (itemCode ?? '').trim();
  if (!code || !Number.isInteger(companyId) || companyId <= 0) return null;
  const { data } = await sb
    .from('mfg_product_price_history')
    .select('sell_price_sen, effective_from')
    .eq('company_id', companyId)
    .eq('item_code', code)
    .gt('effective_from', asOf)
    .order('effective_from', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  const row = data as { sell_price_sen?: number | null; effective_from?: string } | null;
  if (!row || typeof row.sell_price_sen !== 'number' || !row.effective_from) return null;
  return { sellPriceSen: row.sell_price_sen, effectiveFrom: row.effective_from };
}
