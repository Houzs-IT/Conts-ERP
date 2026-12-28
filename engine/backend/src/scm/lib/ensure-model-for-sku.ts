import type { SupabaseClient } from '@supabase/supabase-js';

export function modelCodeForSku(baseModel: string | null, code: string): string {
  const bm = (baseModel ?? '').trim();
  return bm ? bm : code;
}

export interface EnsureModelParams {
  /** Active company. REQUIRED — it is the only scope boundary (service role). */
  companyId: number;
  code: string;
  name: string;
  category: string;
  baseModel: string | null;
}

export type EnsureModelResult =
  | { ok: true; modelId: string; created: boolean }
  | { ok: false; reason: string };

export async function ensureModelForSku(
  sb: SupabaseClient,
  params: EnsureModelParams,
): Promise<EnsureModelResult> {
  const { companyId, code, name, category, baseModel } = params;
  const modelCode = modelCodeForSku(baseModel, code);

  const found = await findModel(sb, companyId, modelCode, category);
  if (!found.ok) return { ok: false, reason: found.reason };
  if (found.modelId) return { ok: true, modelId: found.modelId, created: false };

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const insert = {
    id,
    company_id:      companyId,
    branding:        null,
    model_code:      modelCode,
    name,
    category,
    description:     null,
    photo_url:       null,
    allowed_options: {},
    active:          true,
  };
  const { error: insErr } = await sb.from('product_models').insert(insert);
  if (insErr) {
    if ((insErr as { code?: string }).code === '23505') {
      const race = await findModel(sb, companyId, modelCode, category);
      if (!race.ok) return { ok: false, reason: race.reason };
      if (race.modelId) return { ok: true, modelId: race.modelId, created: false };
    }
    return { ok: false, reason: `product_models insert failed: ${insErr.message}` };
  }
  return { ok: true, modelId: id, created: true };
}

async function findModel(
  sb: SupabaseClient,
  companyId: number,
  modelCode: string,
  category: string,
): Promise<{ ok: true; modelId: string | null } | { ok: false; reason: string }> {
  const { data, error } = await sb
    .from('product_models')
    .select('id')
    .eq('company_id', companyId)
    .eq('model_code', modelCode)
    .eq('category', category)
    .maybeSingle();
  if (error) return { ok: false, reason: `product_models read failed: ${error.message}` };
  const id = (data as { id?: unknown } | null)?.id;
  return { ok: true, modelId: id != null ? String(id) : null };
}
