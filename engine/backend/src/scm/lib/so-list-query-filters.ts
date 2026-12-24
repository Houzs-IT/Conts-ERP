import {
  soDateFilterWindow,
  soFilterField,
  soFilterIsComplete,
  soMoneyToSen,
  soRangeEnds,
  soAddDays,
  soTodayYmd,
  soCategoryBucket,
  parseSoListFilters,
  type SoListFilter,
} from '../shared/so-list-filter-model';
import { normalizePhone } from '../shared/phone';
import { escapeForOr, phoneSearchOrParts } from './postgrest-search';

const MATCH_NOTHING_STAFF_ID = '00000000-0000-0000-0000-000000000000';
const SO_VIEW = 'mfg_sales_orders_with_payment_totals';
const SO_TABLE = 'mfg_sales_orders';

const TEXT_COLUMN: Record<string, string> = {
  branding: 'branding',
  venue: 'venue',
  state: 'customer_state',
  city: 'city',
  salesLocation: 'sales_location',
  name: 'debtor_name',
  customerType: 'customer_type',
  buildingType: 'building_type',
  email: 'email',
};
const TEXT_OR_COLUMNS: Partial<Record<string, readonly string[]>> = {
  reference: ['ref', 'customer_so_no'],
  remarks: ['note', 'remark2', 'remark3', 'remark4'],
};
const DATE_COLUMN: Partial<Record<string, string>> = {
  processingDate: 'processing_date',
  deliveryDate: 'customer_delivery_date',
  orderDate: 'so_date',
};
const TIMESTAMP_COLUMN: Record<string, string> = {
  createdDate: 'created_at',
  lastChangeDate: 'updated_at',
};
const MONEY_COLUMN: Record<string, string> = {
  balance: 'balance_sen_live',
  total: 'local_total_sen',
};
const OUT_OF_DOOR = '(SHIPPED,DELIVERED,INVOICED,CLOSED,CANCELLED)';

const KL_MIDNIGHT = (ymd: string) => `${ymd}T00:00:00+08:00`;

export interface SoListFilterContext {
  myStaffIds: readonly string[];
  todayYmd: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout (see salesScope.ts); the same closure is applied to a page builder, an aggregate builder and a head-count builder. */
function applyOne(q: any, f: SoListFilter, ctx: SoListFilterContext): any {
  const def = soFilterField(f.field);
  if (!def || !soFilterIsComplete(f)) throw new Error(`invalid filter: ${f.field}:${f.op}`);
  switch (def.kind) {
    case 'person':
      return f.op === 'me'
        ? q.in('salesperson_id', ctx.myStaffIds.length > 0 ? [...ctx.myStaffIds] : [MATCH_NOTHING_STAFF_ID])
        : q.eq('salesperson_id', f.value);
    case 'warehouse':
      return q.overlaps('so_line_warehouse_ids', [f.value]);
    case 'text': {
      const v = f.value.trim();
      const orCols = TEXT_OR_COLUMNS[f.field];
      if (orCols) {
        const s = escapeForOr(v);
        const pat = f.op === 'is' ? s : `%${s}%`;
        return q.or(orCols.map((col) => `${col}.ilike.${pat}`).join(','));
      }
      if (f.field === 'contactNo') {
        return q.or(phoneSearchOrParts(escapeForOr(v), v, normalizePhone).join(','));
      }
      return q.ilike(TEXT_COLUMN[f.field], f.op === 'is' ? v : `%${v}%`);
    }
    case 'docRange': {
      const [from, to] = soRangeEnds(f.value);
      let out = q;
      if (from) out = out.gte('doc_no', from);
      if (to) out = out.lte('doc_no', to);
      return out;
    }
    case 'date': {
      const { from, to } = soDateFilterWindow(f, ctx.todayYmd);
      const dateCol = DATE_COLUMN[f.field];
      let out = q;
      if (dateCol) {
        if (from) out = out.gte(dateCol, from);
        if (to) out = out.lte(dateCol, to);
        return out;
      }
      const tsCol = TIMESTAMP_COLUMN[f.field];
      if (from) out = out.gte(tsCol, KL_MIDNIGHT(from));
      if (to) out = out.lt(tsCol, KL_MIDNIGHT(soAddDays(to, 1)));
      return out;
    }
    case 'money': {
      const col = MONEY_COLUMN[f.field];
      if (f.op === 'positive') return q.gt(col, 0);
      if (f.op === 'between') {
        const [a, b] = soRangeEnds(f.value);
        let out = q;
        if (a) out = out.gte(col, soMoneyToSen(a));
        if (b) out = out.lte(col, soMoneyToSen(b));
        return out;
      }
      return q[f.op](col, soMoneyToSen(f.value));
    }
    case 'choice':
      if (f.field === 'itemCategory') return q.overlaps('so_line_categories', [soCategoryBucket(f.value)]);
      if (f.field === 'pendingAmendment') return q.is('so_has_open_amendment', f.value === 'yes');
      if (f.field === 'paymentStatus') {
        if (f.value === 'unpaid') return q.lte('paid_total_sen', 0).gt('balance_sen_live', 0);
        if (f.value === 'deposit') return q.gt('paid_total_sen', 0).gt('balance_sen_live', 0);
        return q.lte('balance_sen_live', 0);
      }
      return q
        .or(`amended_delivery_date.lt.${ctx.todayYmd},and(amended_delivery_date.is.null,customer_delivery_date.lt.${ctx.todayYmd})`)
        .not('status', 'in', OUT_OF_DOOR);
  }
}

export function applySoListFilters<T>(q: T, filters: readonly SoListFilter[], ctx: SoListFilterContext): T {
  let out: any = q;
  for (const f of filters) out = applyOne(out, f, ctx);
  return out as T;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function soListFiltersNeedMe(filters: readonly SoListFilter[]): boolean {
  return filters.some((f) => f.op === 'me');
}

export function soListCountSource(filters: readonly SoListFilter[]): typeof SO_TABLE | typeof SO_VIEW {
  return filters.length > 0 ? SO_VIEW : SO_TABLE;
}

export async function resolveOwnStaffIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped SCM PostgREST client
  sb: any,
  houzsUserId: number | null,
): Promise<{ ok: true; ids: string[] } | { ok: false; reason: string }> {
  if (houzsUserId == null || !Number.isFinite(houzsUserId)) return { ok: true, ids: [MATCH_NOTHING_STAFF_ID] };
  const { data, error } = await sb.from('staff').select('id').eq('user_id', houzsUserId);
  if (error) return { ok: false, reason: String(error.message ?? error) };
  const ids = ((data ?? []) as Array<{ id?: string }>).map((r) => r.id).filter((x): x is string => !!x);
  return { ok: true, ids: ids.length > 0 ? ids : [MATCH_NOTHING_STAFF_ID] };
}

export type PreparedSoListFilters =
  | { ok: true; apply: <T>(q: T) => T; countFrom: typeof SO_TABLE | typeof SO_VIEW }
  | { ok: false; status: 400 | 500; body: { error: string; invalid?: string[]; reason?: string } };

export async function prepareSoListFilters(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped SCM PostgREST client
  sb: any,
  rawParams: readonly string[],
  houzsUserId: number | null,
  now: Date,
): Promise<PreparedSoListFilters> {
  const { filters, invalid } = parseSoListFilters(rawParams);
  if (invalid.length > 0) return { ok: false, status: 400, body: { error: 'invalid_filter', invalid } };
  let myStaffIds: string[] = [];
  if (soListFiltersNeedMe(filters)) {
    const me = await resolveOwnStaffIds(sb, houzsUserId);
    if (!me.ok) return { ok: false, status: 500, body: { error: 'load_failed', reason: `filter owner lookup failed: ${me.reason}` } };
    myStaffIds = me.ids;
  }
  const ctx: SoListFilterContext = { myStaffIds, todayYmd: soTodayYmd(now) };
  return { ok: true, apply: (q) => applySoListFilters(q, filters, ctx), countFrom: soListCountSource(filters) };
}
