import { DO_NOT_DELIVERED_IN_LIST } from '../shared/do-shipped-states';
import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { paginateAll, chunkIn } from '../lib/paginate-all';
import { scopeToCompany } from '../lib/companyScope';
import { canViewAllSales } from '../lib/houzs-perms';
import { resolveSalesScopeIds } from '../lib/salesScope';
import { doLineRemaining } from '../lib/do-line-remaining';
import { todayMyt } from '../lib/my-time';
import { stampSoRefs } from '../lib/so-ref-lookup';

export const unbilledDeliveries = new Hono<{ Bindings: Env; Variables: Variables }>();
unbilledDeliveries.use('*', supabaseAuth);

/* NOT-SHIPPED states — the states we EXCLUDE, expressed as the complement.
   This is deliberately a NEGATIVE filter, and the reason matters:
     • It is exactly DO_PRESHIP_STATUSES {DRAFT, LOADED} ("no stock has left our
       hands yet" — delivery-orders-mfg.ts) plus CANCELLED (delivered nothing).
       Every other state means the inventory OUT was written, i.e. the goods went.
     • status is the PG enum scm.do_status, and a positive `.in()` list naming a
       value the enum does NOT have makes Postgres throw ("invalid input value for
       enum do_status") — a 500, not an empty result. The tree's enum is
       {DRAFT, LOADED, DISPATCHED, IN_TRANSIT, SIGNED, DELIVERED, INVOICED,
       CANCELLED} (base schema + mig 0040 adds DRAFT). This comment used to add
       that delivery-orders-mfg.ts "ALSO carries 'COMPLETED'", and that the tree
       therefore could not settle whether prod's enum had it. PROD SETTLED IT on
       2026-08-17: `?status=delivered` returned 500 `invalid input value for enum
       do_status: "COMPLETED"` in both tenants, so the enum is exactly the eight
       above and COMPLETED has been removed from the shared declaration. This
       report was the one place that guessed the safe way and never broke.
     • The fail direction is deliberate. An unknown status surfaces a row he can
       dismiss; a positive list would have hidden that row's money silently —
       which is the exact failure this whole report exists to catch. */
const NOT_SHIPPED_STATES = DO_NOT_DELIVERED_IN_LIST;

const BUCKETS = [
  { key: '0-30',    label: '0–30 days (normal billing lag)', max: 30 },
  { key: '31-60',   label: '31–60 days',                     max: 60 },
  { key: '61-90',   label: '61–90 days',                     max: 90 },
  { key: '91-180',  label: '91–180 days',                    max: 180 },
  { key: '181-365', label: '181–365 days',                   max: 365 },
  { key: '365+',    label: 'Over 12 months',                 max: Infinity },
] as const;

const bucketOf = (ageDays: number): (typeof BUCKETS)[number] => {
  const b = BUCKETS.find((x) => ageDays <= x.max);
  return b ?? BUCKETS[BUCKETS.length - 1]!;
};

const ageDaysBetween = (fromYmd: string, toYmd: string): number => {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
};

/* Money value of `n` units of a DO line.
   A DO line's total is `max(0, qty*unit_price − discount)` — buildItemRow in
   delivery-orders-mfg.ts. DO lines carry NO tax column (unlike SI lines), so
   there is no tax term to pro-rate. The line discount is a whole-line amount, so
   a PARTIAL quantity takes its pro-rata share of it. When n == delivered this is
   exactly the stored line_total_sen, so a fully-unbilled line reports the
   document's own number and nothing is invented. */
const valueOfUnits = (
  n: number,
  delivered: number,
  unitPriceSen: number,
  discountSen: number,
): number => {
  if (n <= 0 || delivered <= 0) return 0;
  const share = Math.round((discountSen * n) / delivered);
  return Math.max(0, n * unitPriceSen - share);
};

type Row = {
  delivery_order_id: string;
  do_number: string;
  do_date: string;
  age_days: number;
  bucket: string;
  bucket_label: string;
  status: string;
  so_doc_no: string | null;
  debtor_code: string | null;
  debtor_name: string | null;
  phone: string | null;
  salesperson: string | null;
  delivered_sen: number;
  invoiced_sen: number;
  returned_sen: number;
  unbilled_sen: number;
  lines_total: number;
  lines_pending: number;
  partly_invoiced: boolean;
  so_ref?: string | null;
  so_customer_so_no?: string | null;
};

unbilledDeliveries.get('/', async (c) => {
  const sb = c.get('supabase');

  const minAgeDays = Math.max(0, Number(c.req.query('minAgeDays') ?? 0) || 0);
  const bucketFilter = c.req.query('bucket');
  const debtorCode = c.req.query('debtorCode');
  const from = c.req.query('from');
  const to = c.req.query('to');

  /* Row-level visibility — the SAME rule and source of truth as the DO list
     handler (delivery-orders-mfg.ts `.in('salesperson_id', scopeIds)`) and the
     DO detail listing in reports.ts. Without it a scoped rep would read every
     other rep's delivered value through this report while being correctly
     blocked on the module page. Resolved ONCE, outside the pager, so every page
     of a wide range uses one scope.
     NOTE: must pass the REAL Houzs integer user id (houzsUser) — user.id here is
     the bridge's pinned system staff uuid, and feeding that to the scope lookup
     is the documented non-admin 500. */
  const scopeIds = await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c));

  // Shipped DO headers. paginateAll — PostgREST caps every response at 1000 rows
  // and DROPS the rest with no error, and the whole point of this report is a
  // multi-year tail (the owner's book has 1,452 un-invoiced DOs), so a single
  // .select() would silently report the first 1000 and hide the oldest money.
  const { data: doHeaders, error } = await paginateAll<Record<string, unknown>>((pFrom, pTo) => {
    let q = sb
      .from('delivery_orders')
      .select('id, do_number, so_doc_no, debtor_code, debtor_name, phone, do_date, status, salesperson_id, agent')
      .not('status', 'in', NOT_SHIPPED_STATES);
    if (debtorCode) q = q.eq('debtor_code', debtorCode);
    if (from) q = q.gte('do_date', from);
    if (to) q = q.lte('do_date', to);
    if (minAgeDays > 0) q = q.lte('do_date', todayMyt(-minAgeDays));
    /* MULTI-COMPANY ISOLATION. The SCM client is service-role, so RLS is
       bypassed and this app-layer predicate is the ONLY boundary. scopeToCompany
       is three-state (see lib/companyScope): unresolved → no predicate (degrade,
       single-company Houzs unchanged); granted-no-active-company → `.in(...,[])`
       → matches nothing; otherwise → the active company. Everything downstream
       is keyed off the ids this query returns, so scoping here scopes the whole
       report. */
    q = scopeToCompany(q, c);
    if (scopeIds) q = q.in('salesperson_id', scopeIds);
    return q.order('do_date', { ascending: true }).range(pFrom, pTo);
  });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  type Header = {
    id: string; do_number: string; so_doc_no: string | null;
    debtor_code: string | null; debtor_name: string | null; phone: string | null;
    do_date: string; status: string; salesperson_id: string | null; agent: string | null;
  };
  const headers = (doHeaders ?? []) as unknown as Header[];
  if (headers.length === 0) {
    return c.json({ as_of: todayMyt(), rows: [], buckets: emptyBuckets(), totals: emptyTotals() });
  }

  /* THE LINE LEDGER. doLineRemaining is the single source of truth already used
     by the DO→SI and DO→DR pickers and by the SI write-path guards:
         remaining = delivered − invoiced − returned
     per DO line, derived LIVE from the rows (no stored counter to drift), where
     `invoiced` counts sales_invoice_items linked by do_item_id to a NON-cancelled
     invoice and `returned` counts delivery_return_items likewise. Using it here
     means "un-invoiced" in this report is the SAME number the SI picker will
     offer him when he acts on a row — the report cannot promise money the picker
     then refuses to bill.
     It also gives three exclusions for free, as VALUE rather than as guesswork —
     see the unbilled_sen > 0 filter below.

     COST — read this before widening the default. doLineRemaining is built for a
     PICKER (a handful of DOs): it chunks every id list at 200 and issues a
     request per chunk, so it costs roughly one subrequest per 200 DOs plus one
     per 200 DO LINES, twice over (SI links + DR links). Feeding it every shipped
     DO is therefore linear in the whole book, and Workers cap a request at 1000
     subrequests. That is comfortable at today's row counts and is the reason
     minAgeDays is pushed into SQL above — a targeted read stays small. If this
     ever starts timing out, the fix is to make the ledger read set-based (one
     paged sweep per table, joined in memory), NOT to re-implement the
     remaining = delivered − invoiced − returned formula here: a second copy of
     that formula is how the report and the SI picker would start disagreeing
     about what is billable, which is worse than a slow report. */
  const ledger = await doLineRemaining(sb, headers.map((h) => h.id), 'delivered');
  /* REFUSE TO RENDER rather than report a clean book. Every row of this report
     is gated on `a.unbilled > 0` below, so an unreadable ledger drops EVERY row
     and the answer becomes "nothing is outstanding" — on the one screen whose
     entire job is to find money that was delivered and never billed. The
     headers read above already answers a failure this way; the ledger is the
     more expensive half of the same question and gets the same answer. */
  if (!ledger.ok) return c.json({ error: 'load_failed', reason: ledger.reason }, 500);
  const remainingByItem = ledger.lines;

  type Agg = { delivered: number; invoiced: number; returned: number; unbilled: number; lines: number; pending: number };
  const aggByDo = new Map<string, Agg>();
  for (const line of remainingByItem.values()) {
    const a = aggByDo.get(line.deliveryOrderId)
      ?? { delivered: 0, invoiced: 0, returned: 0, unbilled: 0, lines: 0, pending: 0 };
    const val = (n: number) => valueOfUnits(n, line.delivered, line.unitPriceSen, line.discountSen);
    a.delivered += val(line.delivered);
    a.invoiced += val(line.invoiced);
    a.returned += val(line.returned);
    a.unbilled += val(line.remaining);
    a.lines += 1;
    if (line.remaining > 0) a.pending += 1;
    aggByDo.set(line.deliveryOrderId, a);
  }

  const asOf = todayMyt();
  const rows: Row[] = [];
  for (const h of headers) {
    const a = aggByDo.get(h.id);
    if (!a || a.unbilled <= 0) continue;

    const ageDays = ageDaysBetween(h.do_date, asOf);
    const b = bucketOf(ageDays);
    if (bucketFilter && b.key !== bucketFilter) continue;

    rows.push({
      delivery_order_id: h.id,
      do_number: h.do_number,
      do_date: h.do_date,
      age_days: ageDays,
      bucket: b.key,
      bucket_label: b.label,
      status: h.status,
      so_doc_no: h.so_doc_no,
      debtor_code: h.debtor_code,
      debtor_name: h.debtor_name,
      phone: h.phone,
      salesperson: h.agent,
      delivered_sen: a.delivered,
      invoiced_sen: a.invoiced,
      returned_sen: a.returned,
      unbilled_sen: a.unbilled,
      lines_total: a.lines,
      lines_pending: a.pending,
      partly_invoiced: a.invoiced > 0 && a.unbilled > 0,
    });
  }

  const staffIds = [...new Set(
    headers.filter((h) => h.salesperson_id).map((h) => h.salesperson_id as string),
  )];
  if (staffIds.length > 0) {
    const { data: staffRows, error: staffErr } = await chunkIn<{ id: string; name: string | null }>(
      staffIds,
      (batch, pFrom, pTo) => sb.from('staff').select('id, name').in('id', batch).range(pFrom, pTo),
    );
    if (staffErr) return c.json({ error: 'load_failed', reason: staffErr.message }, 500);
    const nameById = new Map<string, string>();
    for (const s of staffRows) if (s.id && s.name) nameById.set(s.id, s.name);
    const spByDo = new Map(headers.map((h) => [h.id, h.salesperson_id]));
    for (const r of rows) {
      const sid = spByDo.get(r.delivery_order_id);
      r.salesperson = (sid ? nameById.get(sid) : null) ?? r.salesperson ?? null;
    }
  }

  await stampSoRefs(sb, rows as unknown as Array<Record<string, unknown>>, 'so_doc_no', (q) => scopeToCompany(q, c), 'unbilled-deliveries');

  rows.sort((x, y) => y.age_days - x.age_days || y.unbilled_sen - x.unbilled_sen);

  const buckets = emptyBuckets();
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  for (const r of rows) {
    const b = byKey.get(r.bucket);
    if (b) { b.rows += 1; b.unbilled_sen += r.unbilled_sen; }
  }
  const totals = {
    rows: rows.length,
    unbilled_sen: rows.reduce((s, r) => s + r.unbilled_sen, 0),
    over_365: {
      rows: rows.filter((r) => r.age_days > 365).length,
      unbilled_sen: rows.filter((r) => r.age_days > 365).reduce((s, r) => s + r.unbilled_sen, 0),
    },
    partly_invoiced: {
      rows: rows.filter((r) => r.partly_invoiced).length,
      unbilled_sen: rows.filter((r) => r.partly_invoiced).reduce((s, r) => s + r.unbilled_sen, 0),
    },
  };

  return c.json({ as_of: asOf, rows, buckets, totals });
});

function emptyBuckets(): Array<{ key: string; label: string; rows: number; unbilled_sen: number }> {
  return BUCKETS.map((b) => ({ key: b.key, label: b.label, rows: 0, unbilled_sen: 0 }));
}

function emptyTotals() {
  return {
    rows: 0,
    unbilled_sen: 0,
    over_365: { rows: 0, unbilled_sen: 0 },
    partly_invoiced: { rows: 0, unbilled_sen: 0 },
  };
}
