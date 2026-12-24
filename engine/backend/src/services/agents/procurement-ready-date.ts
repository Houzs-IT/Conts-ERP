import type { Env } from '../../types';
import { getSupabaseService } from '../../db/supabase';
import { resolveAgentCompany, scopeFor } from './agent-company';
import { PROCUREMENT_AGENT_SETTING_KEY, loadLeadBuffers } from './procurement-learning';
import {
  loadLeadTimeBase,
  resolveLeadDays,
  addCalendarDays,
  LEAD_TIME_SELECT,
  NO_OVERRIDES,
  type LeadBuffers,
  type LeadTimeBase,
  type LeadTimeBreakdown,
} from '../../scm/lib/lead-time';

export interface ReadyDateItem {
  key?: string;
  category: string | null;
  warehouseId: string | null;
  supplierCode?: string | null;
  deliveryDate?: string | null;
}

export interface ReadyDateItemResult {
  key: string | null;
  category: string | null;
  supplierCode: string | null;
  leadDays: LeadTimeBreakdown;
  readyDate: string | null;
}

export interface ReadyDateEstimate {
  asOfDate: string;
  readyDate: string | null;
  leadDaysMax: number;
  perItem: ReadyDateItemResult[];
}

export function estimateReadyDate(
  base: LeadTimeBase,
  buffers: LeadBuffers,
  asOfDate: string,
  items: ReadyDateItem[],
): ReadyDateEstimate {
  const asOf = String(asOfDate ?? '').slice(0, 10);

  const perItem: ReadyDateItemResult[] = items.map((it) => {
    const leadDays = resolveLeadDays(base, NO_OVERRIDES, buffers, {
      warehouseId: it.warehouseId ?? null,
      category: it.category ?? null,
      supplierCode: it.supplierCode ?? null,
      deliveryDate: it.deliveryDate ?? null,
    });
    return {
      key: it.key ?? null,
      category: it.category ?? null,
      supplierCode: it.supplierCode ?? null,
      leadDays,
      readyDate: addCalendarDays(asOf, leadDays.total),
    };
  });

  let leadDaysMax = 0;
  let readyDate: string | null = null;
  for (const r of perItem) {
    if (r.leadDays.total > leadDaysMax) leadDaysMax = r.leadDays.total;
    if (r.readyDate && (readyDate == null || r.readyDate > readyDate)) readyDate = r.readyDate;
  }

  return { asOfDate: asOf, readyDate, leadDaysMax, perItem };
}

export async function estimateReadyDateForCompany(
  env: Env,
  opts: { items: ReadyDateItem[]; asOfDate?: string },
): Promise<ReadyDateEstimate> {
  const db = env.DB;
  const asOf = String(opts.asOfDate ?? new Date().toISOString()).slice(0, 10);

  const sb = getSupabaseService(env);
  const company = scopeFor(await resolveAgentCompany(db, PROCUREMENT_AGENT_SETTING_KEY));
  if (company.refuse) {
    throw new Error(`procurement_company_unresolved: ${company.refuse}`);
  }
  const companyId = company.companyId ?? null;

  const scoped = <Q>(q: Q): Q =>
    companyId != null ? (q as unknown as { eq(c: string, v: unknown): Q }).eq('company_id', companyId) : q;
  const base = await loadLeadTimeBase(
    scoped(sb.from('mrp_category_lead_times').select(LEAD_TIME_SELECT)),
  );
  const buffers = await loadLeadBuffers(db);

  return estimateReadyDate(base, buffers, asOf, opts.items);
}
