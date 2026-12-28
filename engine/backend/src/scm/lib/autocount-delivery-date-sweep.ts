import type { Env } from '../env';
import { getSupabaseService } from '../../db/supabase';
import { callAcRead } from '../../services/autocount-host-read';
import { paginateAll } from './paginate-all';

type Row = Record<string, unknown>;
type PageResult<T> = { data: T[] | null; error: { message: string; code?: string } | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
const asPage = (q: any): PromiseLike<PageResult<Row>> => q as PromiseLike<PageResult<Row>>;

type Sb = ReturnType<typeof getSupabaseService>;

export const DELIVERY_DATE_SWEEP_KEY = 'scm.autocount_delivery_date_sweep';

export type DeliveryDateSweepMode = 'off' | 'plan' | 'apply';

/** The AED_HOUZS book IS Houzs Century. 2990 carries no AutoCount link at all
 *  (owner: 2990 does not sync) and Hookka is a different book, so both are out
 *  of scope by construction — the predicate is here anyway, because every
 *  AutoCount repair in this repo carries one. */
const BOOK_COMPANY_ID = 1;

const WINDOW_DAYS = 120;

const MAX_WRITES_PER_RUN = 200;

interface TypeSpec {
  readonly type: 'SO' | 'DO';
  readonly itemTable: string;
  readonly headerTable: string;
  readonly itemParentCol: string;
  readonly headerKeyCol: string;
  readonly headerDateCols: readonly string[];
  readonly itemSelect: string;
  readonly headerSelect: string;
}

const SPECS: readonly TypeSpec[] = [
  {
    type: 'SO',
    itemTable: 'mfg_sales_order_items',
    headerTable: 'mfg_sales_orders',
    itemParentCol: 'doc_no',
    headerKeyCol: 'doc_no',
    headerDateCols: ['customer_delivery_date'],
    itemSelect: 'id, doc_no, linked_ac_dtlkey, line_delivery_date, line_delivery_date_overridden',
    headerSelect: 'doc_no, customer_delivery_date, amended_delivery_date',
  },
  {
    type: 'DO',
    itemTable: 'delivery_order_items',
    headerTable: 'delivery_orders',
    itemParentCol: 'delivery_order_id',
    headerKeyCol: 'id',
    headerDateCols: ['expected_delivery_at', 'customer_delivery_date'],
    itemSelect: 'id, delivery_order_id, linked_ac_dtlkey, line_delivery_date, line_delivery_date_overridden',
    headerSelect: 'id, expected_delivery_at, customer_delivery_date',
  },
];

export interface DeliveryDateSweepResult {
  mode: DeliveryDateSweepMode;
  since: string;
  hostRouteMissing: boolean;
  hostError: string | null;
  perType: Record<string, { bookRows: number; truncated: boolean; erpLines: number; lineDiffs: number; headerDiffs: number }>;
  linesWritten: number;
  headersWritten: number;
  remaining: number;
}

export async function readDeliveryDateSweepMode(sb: Sb): Promise<DeliveryDateSweepMode> {
  try {
    const { data, error } = await sb
      .from('app_config')
      .select('value')
      .eq('key', DELIVERY_DATE_SWEEP_KEY)
      .maybeSingle();
    if (error || !data) return 'off';
    const v = String((data as { value: unknown }).value ?? '').trim().toLowerCase();
    return v === 'plan' || v === 'apply' ? v : 'off';
  } catch {
    return 'off';
  }
}

export function sweepSince(now: Date, windowDays = WINDOW_DAYS): string {
  const d = new Date(now.getTime() - windowDays * 86400_000);
  return d.toISOString().slice(0, 10);
}

export interface BookDeliveryDate {
  DocNo: string;
  DtlKey: number | string;
  DeliveryDate: string | null;
}

interface ErpLine {
  id: string;
  linked_ac_dtlkey: number | string | null;
  line_delivery_date: string | null;
  line_delivery_date_overridden: boolean | null;
  parent: string | null;
}

export interface LinePlan { id: string; from: string; to: string; parent: string | null }
export interface HeaderPlan { key: string; from: string; to: string }

export function planDeliveryDateSweep(
  bookRows: readonly BookDeliveryDate[],
  erpLines: readonly ErpLine[],
  headerNow: ReadonlyMap<string, { date: string | null; amended: string | null }>,
): { lines: LinePlan[]; headers: HeaderPlan[] } {
  const byKey = new Map<string, string>();
  for (const r of bookRows) {
    if (r.DeliveryDate == null) continue;
    byKey.set(String(r.DtlKey), r.DeliveryDate);
  }

  const lines: LinePlan[] = [];
  const parentDates = new Map<string, Set<string>>();

  for (const l of erpLines) {
    if (l.linked_ac_dtlkey == null) continue;
    const want = byKey.get(String(l.linked_ac_dtlkey));
    if (want == null) continue;
    if (l.parent != null) {
      const s = parentDates.get(l.parent) ?? new Set<string>();
      s.add(want);
      parentDates.set(l.parent, s);
    }
    if (l.line_delivery_date === want) continue;
    if (l.line_delivery_date_overridden === true) continue;
    if (l.line_delivery_date == null) continue;
    lines.push({ id: l.id, from: l.line_delivery_date, to: want, parent: l.parent });
  }

  const headers: HeaderPlan[] = [];
  for (const [parent, dates] of parentDates) {
    if (dates.size !== 1) continue;
    const want = [...dates][0]!;
    const now = headerNow.get(parent);
    if (now == null) continue;
    if (now.amended != null) continue;
    if (now.date == null) continue;
    if (now.date === want) continue;
    headers.push({ key: parent, from: now.date, to: want });
  }
  return { lines, headers };
}

function ymd(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) {
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${String(v.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(v);
  return s.length >= 10 ? s.slice(0, 10) : s;
}

export async function deliveryDateSweep(
  env: Env,
  now: Date = new Date(),
): Promise<DeliveryDateSweepResult> {
  const sb = getSupabaseService(env);
  const since = sweepSince(now);
  const out: DeliveryDateSweepResult = {
    mode: 'off', since, hostRouteMissing: false, hostError: null,
    perType: {}, linesWritten: 0, headersWritten: 0, remaining: 0,
  };
  const mode = await readDeliveryDateSweepMode(sb);
  out.mode = mode;
  if (mode === 'off') return out;

  let budget = MAX_WRITES_PER_RUN;

  for (const spec of SPECS) {
    const res = await callAcRead(env, 'delivery_dates', { Type: spec.type, SinceDeliveryDate: since });
    if (!res.ok) {
      if (res.status === 404) out.hostRouteMissing = true;
      else out.hostError = res.error;
      out.perType[spec.type] = { bookRows: 0, truncated: false, erpLines: 0, lineDiffs: 0, headerDiffs: 0 };
      continue;
    }
    const body = (res.body ?? {}) as { rows?: BookDeliveryDate[]; truncated?: boolean };
    const bookRows = Array.isArray(body.rows) ? body.rows : [];

    const { data: lineRows, error: lineErr } = await paginateAll<Row>((from, to) =>
      asPage(sb.from(spec.itemTable)
        .select(spec.itemSelect)
        .eq('company_id', BOOK_COMPANY_ID)
        .not('linked_ac_dtlkey', 'is', null)
        .order('id')
        .range(from, to)));
    if (lineErr) {
      out.hostError = out.hostError ?? `could not read ${spec.itemTable}: ${lineErr.message}`;
      out.perType[spec.type] = { bookRows: bookRows.length, truncated: body.truncated === true, erpLines: 0, lineDiffs: 0, headerDiffs: 0 };
      continue;
    }
    const erpLines: ErpLine[] = (lineRows ?? []).map((r) => ({
      id: String(r.id),
      linked_ac_dtlkey: (r.linked_ac_dtlkey as number | string | null) ?? null,
      line_delivery_date: ymd(r.line_delivery_date),
      line_delivery_date_overridden: (r.line_delivery_date_overridden as boolean | null) ?? null,
      parent: r[spec.itemParentCol] == null ? null : String(r[spec.itemParentCol]),
    }));

    const parents = [...new Set(erpLines.map((l) => l.parent).filter((p): p is string => !!p))];
    const headerNow = new Map<string, { date: string | null; amended: string | null }>();
    if (parents.length > 0) {
      const { data: hdrRows, error: hdrErr } = await paginateAll<Row>((from, to) =>
        asPage(sb.from(spec.headerTable)
          .select(spec.headerSelect)
          .eq('company_id', BOOK_COMPANY_ID)
          .not('linked_ac_docno', 'is', null)
          .order(spec.headerKeyCol)
          .range(from, to)));
      if (!hdrErr) {
        for (const h of hdrRows ?? []) {
          headerNow.set(String(h[spec.headerKeyCol]), {
            date: ymd(h[spec.headerDateCols[0]!]),
            amended: ymd(h.amended_delivery_date),
          });
        }
      }
    }

    const plan = planDeliveryDateSweep(bookRows, erpLines, headerNow);
    out.perType[spec.type] = {
      bookRows: bookRows.length, truncated: body.truncated === true,
      erpLines: erpLines.length, lineDiffs: plan.lines.length, headerDiffs: plan.headers.length,
    };
    if (mode !== 'apply') { out.remaining += plan.lines.length + plan.headers.length; continue; }

    for (const l of plan.lines) {
      if (budget <= 0) { out.remaining += 1; continue; }
      const { error } = await sb.from(spec.itemTable)
        .update({ line_delivery_date: l.to })
        .eq('id', l.id)
        .eq('company_id', BOOK_COMPANY_ID);
      if (!error) { out.linesWritten += 1; budget -= 1; }
    }
    for (const h of plan.headers) {
      if (budget <= 0) { out.remaining += 1; continue; }
      const patch: Record<string, string> = {};
      for (const c of spec.headerDateCols) patch[c] = h.to;
      const { error } = await sb.from(spec.headerTable)
        .update(patch)
        .eq(spec.headerKeyCol, h.key)
        .eq('company_id', BOOK_COMPANY_ID);
      if (!error) { out.headersWritten += 1; budget -= 1; }
    }
  }
  return out;
}
