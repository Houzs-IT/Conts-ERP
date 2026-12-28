import { Hono } from "hono";
import { supabaseAuth } from "../middleware/auth";
import type { Env, Variables } from "../env";
import { paginateAll } from "../lib/paginate-all";
import { resolvePoEstimateDates } from "../lib/po-line-export";
import {
  scopeToCompany,
  activeCompanyId,
  scopeToAllowedCompanies,
  companyCodeMap,
  withCompanyCode,
} from "../lib/companyScope";
import { stampOrderDeposit } from "../lib/si-list-stamps";
import { creditNotesOf } from "../lib/si-credit-notes";
import {
  summariseSiOutstanding, unavailableSiSummary, SI_SUMMARY_COLS,
} from "../lib/si-outstanding-summary";
import { reduceAgingSnapshot, type AgingMvRow } from "../lib/ar-aging";
import { stampSoRefs } from "../lib/so-ref-lookup";

export const outstanding = new Hono<{ Bindings: Env; Variables: Variables }>();
outstanding.use("*", supabaseAuth);

const MODULES: Record<string, { view: string; dateCol: string }> = {
  po:  { view: "v_po_outstanding",  dateCol: "po_date" },
  grn: { view: "v_grn_outstanding", dateCol: "received_at" },
  pi:  { view: "v_pi_outstanding",  dateCol: "invoice_date" },
  pr:  { view: "v_pr_outstanding",  dateCol: "return_date" },
  so:  { view: "v_so_outstanding",  dateCol: "so_date" },
  do:  { view: "v_do_outstanding",  dateCol: "do_date" },
  si:  { view: "v_si_outstanding",  dateCol: "invoice_date" },
};

const SO_DOC_KEY: Record<string, string> = { so: "doc_no", do: "so_doc_no", si: "so_doc_no" };

for (const [slug, { view, dateCol }] of Object.entries(MODULES)) {
  outstanding.get(`/${slug}`, async (c) => {
    const sb = c.get("supabase");
    const outstandingParam = c.req.query("outstanding");
    const from = c.req.query("from");
    const to = c.req.query("to");

    const { data, error } = await paginateAll((pFrom, pTo) => {
      let q = sb.from(view).select("*").order(dateCol, { ascending: false });
      q = scopeToCompany(q, c);
      if (outstandingParam === "true" || outstandingParam == null) {
        q = q.eq("is_outstanding", true);
      } else if (outstandingParam === "false") {
        q = q.eq("is_outstanding", false);
      }
      /* LEAK GUARD (DRAFT) — a DRAFT Sales Invoice has not posted AR yet, so it
         must never appear in the SI Outstanding / AR-aging list. The
         v_si_outstanding view's is_outstanding CASE only excludes PAID/CANCELLED
         (it would mark a DRAFT outstanding), so filter DRAFT out here. The view
         exposes s.status, so this is safe (verified 0059_outstanding_views.sql). */
      if (slug === "si") q = q.neq("status", "DRAFT");
      if (from) q = q.gte(dateCol, from);
      if (to) q = q.lte(dateCol, to);
      return q.range(pFrom, pTo);
    });
    if (error) {
      if (/relation .* does not exist/i.test(error.message)) {
        return c.json({ rows: [] });
      }
      return c.json({ error: "load_failed", reason: error.message }, 500);
    }
    /* The SI rows carry `outstanding_sen` straight off the view, which is
       `total_sen - paid_sen` and therefore blind to a deposit taken on the
       SOURCE SALES ORDER — the same blindness the invoice list had until
       2026-08-23 (docs/bugs/0526-*). Adjusted HERE rather than in the view:
       recreating a view is a NEW object with an empty ACL, which is how 0189
       took the Sales Order list down for every user (CLAUDE.md, *Release
       discipline*), and the allocation is a per-order rule no SQL column can
       express anyway. The stamp is the SAME function the invoice list uses, so
       the two screens cannot drift.

       `so_deposit_applied_sen === null` means the stamp could not read the
       orders; the row then keeps the view's larger figure, which is the only
       direction this page may be wrong in. The customers' credit notes knocked
       off each invoice (`credit_notes_sen`, si-credit-notes.ts) come off the
       same way. */
    if (slug === 'si') {
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      await stampOrderDeposit(sb, rows, activeCompanyId(c) ?? null);
      for (const r of rows) {
        const less = Math.max(0, Number(r.so_deposit_applied_sen ?? 0)) + creditNotesOf(r);
        if (less > 0) r.outstanding_sen = Math.max(0, Number(r.outstanding_sen ?? 0) - less);
      }
    }
    const soKey = SO_DOC_KEY[slug];
    if (soKey) {
      await stampSoRefs(sb, (data ?? []) as Array<Record<string, unknown>>, soKey, (q) => scopeToCompany(q, c), `outstanding/${slug}`);
    }
    return c.json({ rows: data ?? [] });
  });
}

outstanding.get("/po-lines", async (c) => {
  const sb = c.get("supabase");
  const outstandingParam = c.req.query("outstanding");
  const from = c.req.query("from");
  const to = c.req.query("to");

  const { data, error } = await paginateAll((pFrom, pTo) => {
    let q = sb
      .from("v_po_outstanding_lines")
      .select("*")
      .order("po_date", { ascending: false });
    q = scopeToAllowedCompanies(q, c);
    if (outstandingParam === "true" || outstandingParam == null) {
      q = q.eq("is_outstanding", true);
    } else if (outstandingParam === "false") {
      q = q.eq("is_outstanding", false);
    }
    if (from) q = q.gte("po_date", from);
    if (to) q = q.lte("po_date", to);
    return q.range(pFrom, pTo);
  });
  if (error) {
    if (/relation .* does not exist/i.test(error.message)) {
      return c.json({ rows: [] });
    }
    return c.json({ error: "load_failed", reason: error.message }, 500);
  }
  const viewRows = (data ?? []) as Array<Record<string, unknown>>;
  const est = await resolvePoEstimateDates(sb, (q) => scopeToAllowedCompanies(q, c), viewRows);
  if (est.error) return c.json({ error: "load_failed", reason: est.error }, 500);
  const codes = companyCodeMap(c);
  const rows = viewRows.map((r) => {
    const [d1, d2, d3] = est.byLineId.get(String(r.po_item_id ?? "")) ?? [null, null, null];
    return withCompanyCode(
      { ...r, estimate_delivery_date_1: d1, estimate_delivery_date_2: d2, estimate_delivery_date_3: d3 },
      codes,
    );
  });
  return c.json({ rows });
});

const SUMMARY_AGG: Record<
  string,
  { pkCol: string; amtCol: string | null; outCol: string | null }
> = {
  po:  { pkCol: "id",     amtCol: "total_sen",       outCol: null },
  grn: { pkCol: "id",     amtCol: null,                outCol: null },
  pi:  { pkCol: "id",     amtCol: "total_sen",       outCol: "outstanding_sen" },
  pr:  { pkCol: "id",     amtCol: null,                outCol: null },
  so:  { pkCol: "doc_no", amtCol: "local_total_sen", outCol: null },
  do:  { pkCol: "id",     amtCol: null,                outCol: null },
  si:  { pkCol: "id",     amtCol: "total_sen",       outCol: "outstanding_sen" },
};

outstanding.get("/summary", async (c) => {
  const sb = c.get("supabase");
  const from = c.req.query("from");
  const to = c.req.query("to");
  const wantSnapshot = c.req.query("snapshot") === "1";

  if (wantSnapshot && !from && !to) {
    const meta = await sb
      .from("mv_ar_aging_meta")
      .select("refreshed_at")
      .limit(1)
      .maybeSingle();
    if (!meta.error) {
      let mvQ = sb
        .from("mv_ar_aging")
        .select("module, cnt, total_sen, total_outstanding_sen");
      mvQ = scopeToCompany(mvQ, c);
      const { data, error } = await mvQ;
      if (!error) {
        const snap = reduceAgingSnapshot((data ?? []) as AgingMvRow[]);
        const si = snap.si as unknown as Record<string, unknown> | undefined;
        if (si) {
          si.deposit_applied = false;
          si.deposit_note = 'Nightly snapshot: deposits taken on the sales orders are not subtracted, so this figure may be too high. Reload without ?snapshot=1 for the live figure.';
        }
        return c.json({
          summary: snap,
          snapshot: true,
          refreshed_at: (meta.data?.refreshed_at as string | null) ?? null,
        });
      }
    }
  }

  const summary: Record<
    string,
    {
      count: number; total_sen?: number; total_outstanding_sen?: number;
      deposit_applied?: boolean; deposit_note?: string | null; unavailable?: true;
    }
  > = {};

  // Shared filter set — IDENTICAL to the individual endpoints' outstanding path:
  // is_outstanding=true + company scope + SI DRAFT leak-guard + optional date range.
  // Typed loosely (any) on purpose: the dynamic aggregate `.select("cnt:...")`
  // string defeats supabase-js's static column-type inference, so we chain the
  // PostgREST filter methods structurally without dragging in the builder's type.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const applyFilters = (q0: any, slug: string, dateCol: string): any => {
    let q = q0.eq("is_outstanding", true);
    q = scopeToCompany(q, c);
    if (slug === "si") q = q.neq("status", "DRAFT");
    if (from) q = q.gte(dateCol, from);
    if (to) q = q.lte(dateCol, to);
    return q;
  };

  for (const [slug, { view, dateCol }] of Object.entries(MODULES)) {
    const agg = SUMMARY_AGG[slug];
    let done = false;
    if (slug === "si") {
      const aggRow = agg
        ? await applyFilters(
            sb.from(view).select(`cnt:${agg.pkCol}.count(),amt:${agg.amtCol}.sum(),outs:${agg.outCol}.sum()`),
            slug, dateCol,
          )
        : { data: null, error: { message: "no aggregate configured" } };
      const r0 = ((aggRow.data ?? []) as Array<Record<string, unknown>>)[0] ?? {};
      const aggregate = aggRow.error
        ? null
        : { count: Number(r0.cnt ?? 0), total_sen: Number(r0.amt ?? 0), total_outstanding_sen: Number(r0.outs ?? 0) };
      try {
        summary[slug] = await summariseSiOutstanding(
          sb,
          (pFrom, pTo) => applyFilters(sb.from(view).select(SI_SUMMARY_COLS), slug, dateCol).range(pFrom, pTo),
          activeCompanyId(c) ?? null,
          aggregate,
        );
      } catch (e) {
        /* A throw here is a missing view or a broken client. It must not become
           a zeroed module: on this page a 0 reads as "nothing outstanding". */
        summary[slug] = unavailableSiSummary(e instanceof Error ? e.message : String(e));
      }
      continue;
    }

    if (agg) {
      const parts = [`cnt:${agg.pkCol}.count()`];
      if (agg.amtCol) parts.push(`amt:${agg.amtCol}.sum()`);
      if (agg.outCol) parts.push(`outs:${agg.outCol}.sum()`);
      const { data, error } = await applyFilters(
        sb.from(view).select(parts.join(",")),
        slug,
        dateCol,
      );
      if (!error) {
        const row = ((data ?? []) as Array<Record<string, unknown>>)[0] ?? {};
        summary[slug] = {
          count: Number(row.cnt ?? 0),
          total_sen: agg.amtCol ? Number(row.amt ?? 0) : 0,
          total_outstanding_sen: agg.outCol ? Number(row.outs ?? 0) : 0,
        };
        done = true;
      }
    }

    if (!done) {
      const { data } = await paginateAll((pFrom, pTo) =>
        applyFilters(sb.from(view).select("*"), slug, dateCol).range(pFrom, pTo),
      );
      const rows = (data ?? []) as Array<Record<string, unknown>>;
      summary[slug] = {
        count: rows.length,
        total_sen: rows.reduce(
          (s, r) => s + Number(r.total_sen ?? r.local_total_sen ?? 0),
          0,
        ),
        total_outstanding_sen: rows.reduce(
          (s, r) => s + Number(r.outstanding_sen ?? 0),
          0,
        ),
      };
    }
  }
  return c.json({ summary, snapshot: false, refreshed_at: null });
});

export default outstanding;
