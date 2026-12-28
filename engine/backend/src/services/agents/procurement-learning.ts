import type { ConfigParamRule } from '../agent-console';
import { readAgentSetting } from '../agent-console';
import { paginateAll } from '../../scm/lib/paginate-all';
import type { LeadBuffers } from '../../scm/lib/lead-time';
import type { ReceiptUnit, LoadUnit } from './procurement-capacity';

export type SbLike = {
  from: (t: string) => {
    select: (cols: string) => {
      eq: (c: string, v: unknown) => any;
      in: (c: string, v: unknown[]) => any;
      gte: (c: string, v: unknown) => any;
      order: (c: string, o?: unknown) => any;
      range: (a: number, b: number) => any;
    };
  };
};

export const PROCUREMENT_AGENT_SETTING_KEY = 'agents.procurement';

export const PROCUREMENT_SUPPLIER_BUFFER_RULE: ConfigParamRule = {
  pattern: /^procurement\.supplierBufferDays\.([A-Za-z0-9_-]{1,40})$/,
  min: 0,
  max: 30,
  settingKey: PROCUREMENT_AGENT_SETTING_KEY,
  path: (m) => ['supplierBufferDays', m[1]],
};

export const PROCUREMENT_SEASON_BUFFER_RULE: ConfigParamRule = {
  pattern: /^procurement\.seasonBufferDays\.(0[1-9]|1[0-2])$/,
  min: 0,
  max: 30,
  settingKey: PROCUREMENT_AGENT_SETTING_KEY,
  path: (m) => ['seasonBufferDays', m[1]],
};

export interface ReceiptSample {
  poNumber: string;
  supplierCode: string;
  supplierName: string | null;
  askedDate: string;
  actualDate: string;
}

export interface LearnerConfig {
  minSamples: number;
  percentile: number;
  minDelta: number;
}

export const DEFAULT_LEARNER_CONFIG: LearnerConfig = {
  minSamples: 5,
  percentile: 75,
  minDelta: 2,
};

export interface BufferFinding {
  paramKey: string;
  subject: string;
  samples: number;
  medianSlipDays: number;
  percentileSlipDays: number;
  worstSlipDays: number;
  currentDays: number;
  proposedDays: number;
  reason: string;
}

export function slipDays(askedDate: string, actualDate: string): number | null {
  const a = Date.parse(`${(askedDate ?? '').slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${(actualDate ?? '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function percentileOf(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const p = Math.min(100, Math.max(0, pct));
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank - 1))];
}

function median(values: number[]): number {
  return percentileOf(values, 50);
}

export function learnSupplierBuffers(
  samples: ReceiptSample[],
  currentBuffers: Record<string, number>,
  cfg: LearnerConfig = DEFAULT_LEARNER_CONFIG,
): BufferFinding[] {
  const bySupplier = new Map<string, { name: string | null; slips: number[] }>();

  for (const s of samples) {
    const code = (s.supplierCode ?? '').trim();
    if (!code) continue;
    const slip = slipDays(s.askedDate, s.actualDate);
    if (slip == null) continue;
    const bucket = bySupplier.get(code) ?? { name: s.supplierName, slips: [] };
    bucket.slips.push(slip);
    bySupplier.set(code, bucket);
  }

  const out: BufferFinding[] = [];
  for (const [code, { name, slips }] of bySupplier) {
    if (slips.length < cfg.minSamples) continue;
    const paramKey = `procurement.supplierBufferDays.${code}`;
    if (!PROCUREMENT_SUPPLIER_BUFFER_RULE.pattern.test(paramKey)) continue;

    const p = percentileOf(slips, cfg.percentile);
    const proposed = Math.max(0, Math.min(PROCUREMENT_SUPPLIER_BUFFER_RULE.max, Math.round(p)));
    const current = Number.isFinite(currentBuffers[code]) ? Number(currentBuffers[code]) : 0;
    if (Math.abs(proposed - current) < cfg.minDelta) continue;

    const med = median(slips);
    const worst = Math.max(...slips);
    out.push({
      paramKey,
      subject: name ? `${name} (${code})` : code,
      samples: slips.length,
      medianSlipDays: med,
      percentileSlipDays: p,
      worstSlipDays: worst,
      currentDays: current,
      proposedDays: proposed,
      reason:
        `${name ?? code}: ${slips.length} completed POs. ` +
        `Median ${fmtDays(med)} vs the date we asked for, p${cfg.percentile} ${fmtDays(p)}, worst ${fmtDays(worst)}. ` +
        `Buffer ${current}d -> ${proposed}d so ${cfg.percentile}% of their receipts land before the customer's date.`,
    });
  }

  return out.sort((a, b) => b.proposedDays - a.proposedDays);
}

export function learnSeasonBuffers(
  samples: ReceiptSample[],
  currentBuffers: Record<string, number>,
  cfg: LearnerConfig = DEFAULT_LEARNER_CONFIG,
): BufferFinding[] {
  const byMonth = new Map<string, number[]>();

  for (const s of samples) {
    const month = (s.askedDate ?? '').slice(5, 7);
    if (!/^(0[1-9]|1[0-2])$/.test(month)) continue;
    const slip = slipDays(s.askedDate, s.actualDate);
    if (slip == null) continue;
    const arr = byMonth.get(month) ?? [];
    arr.push(slip);
    byMonth.set(month, arr);
  }

  const out: BufferFinding[] = [];
  for (const [month, slips] of byMonth) {
    if (slips.length < cfg.minSamples) continue;
    const p = percentileOf(slips, cfg.percentile);
    const proposed = Math.max(0, Math.min(PROCUREMENT_SEASON_BUFFER_RULE.max, Math.round(p)));
    const current = Number.isFinite(currentBuffers[month]) ? Number(currentBuffers[month]) : 0;
    if (Math.abs(proposed - current) < cfg.minDelta) continue;

    out.push({
      paramKey: `procurement.seasonBufferDays.${month}`,
      subject: MONTH_NAMES[month] ?? month,
      samples: slips.length,
      medianSlipDays: median(slips),
      percentileSlipDays: p,
      worstSlipDays: Math.max(...slips),
      currentDays: current,
      proposedDays: proposed,
      reason:
        `${MONTH_NAMES[month] ?? month} deliveries: ${slips.length} completed POs due that month. ` +
        `Median ${fmtDays(median(slips))} vs the date we asked for, p${cfg.percentile} ${fmtDays(p)}. ` +
        `Season buffer ${current}d -> ${proposed}d.`,
    });
  }

  return out.sort((a, b) => b.proposedDays - a.proposedDays);
}

function fmtDays(d: number): string {
  if (d === 0) return 'on time';
  return d > 0 ? `${d}d late` : `${Math.abs(d)}d early`;
}

export async function loadLeadBuffers(db: D1Database): Promise<LeadBuffers> {
  try {
    const cfg = await readAgentSetting<Record<string, unknown>>(db, PROCUREMENT_AGENT_SETTING_KEY);
    return {
      supplierBufferDays: asNumberMap(cfg?.supplierBufferDays),
      seasonBufferDays: asNumberMap(cfg?.seasonBufferDays),
    };
  } catch (e) {
    console.warn('[procurement-learning] buffer read failed; falling back to base lead only:', e);
    return { supplierBufferDays: {}, seasonBufferDays: {} };
  }
}

function asNumberMap(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const n = Number(raw);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

export async function loadCapacityEvidence(
  sb: SbLike,
  opts: { sinceIso: string },
): Promise<ReceiptUnit[]> {
  type GrnRow = {
    id: string;
    supplier_id: string;
    received_at: string | null;
    purchase_order_id: string | null;
  };
  const { data: grns, error: gErr } = await paginateAll<GrnRow>((from, to) =>
    sb
      .from('grns')
      .select('id, supplier_id, received_at, purchase_order_id')
      .eq('status', 'POSTED')
      .gte('received_at', opts.sinceIso.slice(0, 10))
      .order('id')
      .range(from, to),
  );
  if (gErr) throw new Error(`procurement_capacity_grn_load_failed: ${gErr.message}`);
  const grnRows = (grns ?? []).filter((g) => g.received_at && g.supplier_id);
  if (grnRows.length === 0) return [];

  const poIds = [...new Set(grnRows.map((g) => g.purchase_order_id).filter((x): x is string => Boolean(x)))];
  const askedByPo = new Map<string, string>();
  for (let i = 0; i < poIds.length; i += 200) {
    type PoRow = { id: string; expected_at: string | null };
    const { data: pos, error: pErr } = await paginateAll<PoRow>((from, to) =>
      sb
        .from('purchase_orders')
        .select('id, expected_at')
        .in('id', poIds.slice(i, i + 200))
        .order('id')
        .range(from, to),
    );
    if (pErr) throw new Error(`procurement_capacity_po_load_failed: ${pErr.message}`);
    for (const p of pos ?? []) if (p.expected_at) askedByPo.set(p.id, p.expected_at.slice(0, 10));
  }

  const grnIds = grnRows.map((g) => g.id);
  type ItemRow = { grn_id: string; qty_accepted: number | null; item_group: string | null };
  const items: ItemRow[] = [];
  for (let i = 0; i < grnIds.length; i += 200) {
    const { data: rows, error: iErr } = await paginateAll<ItemRow>((from, to) =>
      sb
        .from('grn_items')
        .select('grn_id, qty_accepted, item_group')
        .in('grn_id', grnIds.slice(i, i + 200))
        .order('grn_id')
        .range(from, to),
    );
    if (iErr) throw new Error(`procurement_capacity_item_load_failed: ${iErr.message}`);
    items.push(...(rows ?? []));
  }

  const supCodeById = await loadSupplierCodes(sb);
  const grnById = new Map(grnRows.map((g) => [g.id, g]));

  const out: ReceiptUnit[] = [];
  for (const it of items) {
    const g = grnById.get(it.grn_id);
    if (!g) continue;
    const code = supCodeById.get(g.supplier_id);
    const category = (it.item_group ?? '').trim();
    const qty = Number(it.qty_accepted);
    if (!code || !category || !Number.isFinite(qty) || qty <= 0) continue;

    const asked = g.purchase_order_id ? askedByPo.get(g.purchase_order_id) : undefined;
    const received = g.received_at!.slice(0, 10);
    if (!asked) continue;
    const slip = slipDays(asked, received);
    if (slip == null) continue;

    out.push({ supplierCode: code, category, receivedDate: received, qty, slipDays: slip });
  }
  return out;
}

export async function loadDraftedQtyBySoItem(sb: SbLike): Promise<Map<string, number>> {
  type Row = { so_item_id: string | null; qty: number | null };
  const { data, error } = await paginateAll<Row>((from, to) =>
    sb
      .from('purchase_order_items')
      .select('so_item_id, qty, po:purchase_orders!inner ( status )')
      .eq('po.status', 'DRAFT')
      .order('id')
      .range(from, to),
  );
  if (error) throw new Error(`procurement_drafted_load_failed: ${error.message}`);

  const out = new Map<string, number>();
  for (const r of (data ?? []) as Row[]) {
    const id = (r.so_item_id ?? '').trim();
    const q = Number(r.qty ?? 0);
    if (!id || !Number.isFinite(q) || q <= 0) continue;
    out.set(id, (out.get(id) ?? 0) + q);
  }
  return out;
}

export async function loadOpenLoad(
  sb: SbLike,
): Promise<LoadUnit[]> {
  type Row = {
    qty: number | null;
    received_qty: number | null;
    delivery_date: string | null;
    item_group: string | null;
    po: { status: string; expected_at: string | null; supplier_id: string | null } | null;
  };
  const { data, error } = await paginateAll<Row>((from, to) =>
    sb
      .from('purchase_order_items')
      .select('qty, received_qty, delivery_date, item_group, po:purchase_orders!inner ( status, expected_at, supplier_id )')
      .in('po.status', ['SUBMITTED', 'PARTIALLY_RECEIVED'])
      .order('id')
      .range(from, to),
  );
  if (error) throw new Error(`procurement_capacity_load_load_failed: ${error.message}`);

  const supCodeById = await loadSupplierCodes(sb);
  const out: LoadUnit[] = [];
  for (const r of (data ?? []) as Row[]) {
    if (!r.po?.supplier_id) continue;
    const code = supCodeById.get(r.po.supplier_id);
    const category = (r.item_group ?? '').trim();
    const dueDate = (r.delivery_date ?? r.po.expected_at ?? '').slice(0, 10);
    const left = Number(r.qty ?? 0) - Number(r.received_qty ?? 0);
    if (!code || !category || !dueDate || !Number.isFinite(left) || left <= 0) continue;
    out.push({ supplierCode: code, category, dueDate, qty: left });
  }
  return out;
}

async function loadSupplierCodes(sb: SbLike): Promise<Map<string, string>> {
  type SupRow = { id: string; code: string | null };
  const { data, error } = await paginateAll<SupRow>((from, to) =>
    sb
      .from('suppliers')
      .select('id, code')
      .order('id')
      .range(from, to),
  );
  if (error) throw new Error(`procurement_supplier_codes_load_failed: ${error.message}`);
  const m = new Map<string, string>();
  for (const s of data ?? []) if (s.code) m.set(s.id, s.code.trim());
  return m;
}

export async function loadReceiptSamples(
  sb: SbLike,
  opts: { sinceIso: string; companyId: number | null },
): Promise<ReceiptSample[]> {
  const scope = <Q>(q: Q): Q =>
    opts.companyId != null ? (q as unknown as { eq(c: string, v: unknown): Q }).eq('company_id', opts.companyId) : q;

  type PoRow = { id: string; po_number: string; supplier_id: string; expected_at: string | null };
  const { data: pos, error: poErr } = await paginateAll<PoRow>((from, to) =>
    scope(
      sb
        .from('purchase_orders')
        .select('id, po_number, supplier_id, expected_at')
        .eq('status', 'RECEIVED')
        .gte('po_date', opts.sinceIso.slice(0, 10)),
    )
      .order('id')
      .range(from, to),
  );
  if (poErr) throw new Error(`procurement_learning_po_load_failed: ${poErr.message}`);
  const poRows = (pos ?? []).filter((p) => p.expected_at && p.supplier_id);
  if (poRows.length === 0) return [];

  type GrnRow = { purchase_order_id: string; received_at: string | null };
  const receiptByPo = new Map<string, string>();
  const ids = poRows.map((p) => p.id);
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: grns, error: gErr } = await paginateAll<GrnRow>((from, to) =>
      sb
        .from('grns')
        .select('purchase_order_id, received_at')
        .in('purchase_order_id', chunk)
        .eq('status', 'POSTED')
        .order('purchase_order_id')
        .range(from, to),
    );
    if (gErr) throw new Error(`procurement_learning_grn_load_failed: ${gErr.message}`);
    for (const g of grns ?? []) {
      const at = (g.received_at ?? '').slice(0, 10);
      if (!at) continue;
      const prev = receiptByPo.get(g.purchase_order_id);
      if (!prev || at > prev) receiptByPo.set(g.purchase_order_id, at);
    }
  }

  type SupRow = { id: string; code: string | null; name: string | null };
  const { data: sups, error: sErr } = await paginateAll<SupRow>((from, to) =>
    scope(sb.from('suppliers').select('id, code, name')).order('id').range(from, to),
  );
  if (sErr) throw new Error(`procurement_learning_supplier_load_failed: ${sErr.message}`);
  const supById = new Map((sups ?? []).map((s) => [s.id, s]));

  const out: ReceiptSample[] = [];
  for (const p of poRows) {
    const actual = receiptByPo.get(p.id);
    if (!actual) continue;
    const sup = supById.get(p.supplier_id);
    const code = (sup?.code ?? '').trim();
    if (!code) continue;
    out.push({
      poNumber: p.po_number,
      supplierCode: code,
      supplierName: sup?.name ?? null,
      askedDate: p.expected_at!.slice(0, 10),
      actualDate: actual,
    });
  }
  return out;
}

const MONTH_NAMES: Record<string, string> = {
  '01': 'January', '02': 'February', '03': 'March', '04': 'April',
  '05': 'May', '06': 'June', '07': 'July', '08': 'August',
  '09': 'September', '10': 'October', '11': 'November', '12': 'December',
};
