import type { SaveProblem } from '../shared/so-save-problems';
import { acAgentProblem } from './ac-preflight';
import { pgrestIn } from './pgrest-in-list';

export const SO_CONFIRM_CHECK_FAILED = 'so_confirm_check_failed';

const checkFailedProblem = (reason: string): SaveProblem => ({
  code: SO_CONFIRM_CHECK_FAILED,
  message:
    'Could not check this order against the confirm rules, so it is left as a draft rather '
    + `than confirmed on a check that never ran — try again (${reason}).`,
});

export type SoConfirmLineFacts = {
  itemCode: string | null | undefined;
  group: string | null | undefined;
  lineNo?: number | null;
  description?: string | null;
};

export type SoConfirmFacts = {
  salespersonId: string | number | null | undefined;
  agent: string | null | undefined;
  venue: string | null | undefined;
  venueId: string | null | undefined;
  venueOptional?: boolean;
  lines: readonly SoConfirmLineFacts[];
  nonCatalogCodes?: readonly string[];
};

const blank = (v: unknown): boolean => v == null || String(v).trim() === '';

export function collectSoConfirmProblems(facts: SoConfirmFacts): SaveProblem[] {
  const out: SaveProblem[] = [];

  const agentProblem = acAgentProblem({
    salespersonId: facts.salespersonId,
    agent: facts.agent,
  });
  if (agentProblem) out.push(agentProblem);

  if (!facts.venueOptional && blank(facts.venue) && blank(facts.venueId)) {
    out.push({
      code: 'venue_required',
      message: 'A venue is required before this order can be confirmed.',
      field: 'Venue',
    });
  }

  const nonCatalog = new Set((facts.nonCatalogCodes ?? []).map((c) => c.trim()).filter(Boolean));
  facts.lines.forEach((l, idx) => {
    const code = String(l.itemCode ?? '').trim();
    if (!code) {
      const name = String(l.description ?? '').trim();
      const where = l.lineNo != null ? `Line ${l.lineNo}` : `Line ${idx + 1}`;
      out.push({
        code: 'so_line_no_product',
        message: `${where}${name ? ` ("${name}")` : ''} has no catalog product picked — pick a real SKU before confirming.`,
        ...(name ? { line: name } : {}),
        field: 'Product',
      });
      return;
    }
    if (nonCatalog.has(code)) {
      out.push({
        code: 'so_line_not_catalog',
        message: `${code} is not in the product catalog — pick a real SKU before confirming.`,
        line: code,
        field: 'Product',
      });
    }
  });

  return out;
}

/** IO wrapper for the status route: load the header + non-cancelled lines +
 *  catalog membership for one doc, and collect the confirm problems. The
 *  catalog read is scoped to the SO's OWN company (mfg_products.code is only
 *  unique per company); a company-less legacy header degrades to an unscoped
 *  read, matching validateItemCodes. */
export async function soConfirmProblemsForDoc(sb: any, docNo: string): Promise<SaveProblem[]> {
  const { data: head, error: headErr } = await sb
    .from('mfg_sales_orders')
    .select('salesperson_id, agent, venue, venue_id, company_id')
    .eq('doc_no', docNo)
    .maybeSingle();
  if (headErr) return [checkFailedProblem(`header: ${headErr.message}`)];
  const h = (head ?? {}) as {
    salesperson_id?: string | number | null; agent?: string | null;
    venue?: string | null; venue_id?: string | null; company_id?: number | null;
  };
  const { data: items, error: itemsErr } = await sb
    .from('mfg_sales_order_items')
    .select('item_code, item_group, description, line_no, cancelled')
    .eq('doc_no', docNo);
  /* THE ONE THAT LET THE ORDER THROUGH. `items ?? []` folded a failed read into
     an order with NO lines, every per-line rule then had nothing to object to,
     the gate returned zero problems, and the DRAFT was confirmed — and enqueued
     to AutoCount — carrying the placeholder and free-text lines this gate exists
     to stop. The header and catalog reads below already refused by accident
     (an empty header reads as "no salesperson", an empty catalog reads as "every
     code is non-catalog"), but they refused with a sentence that named the wrong
     problem. All three now say what actually happened. */
  if (itemsErr) return [checkFailedProblem(`lines: ${itemsErr.message}`)];
  const lines = ((items ?? []) as Array<{
    item_code: string | null; item_group: string | null;
    description: string | null;
    line_no: number | null; cancelled: boolean | null;
  }>).filter((i) => !i.cancelled);

  const codes = [...new Set(lines.map((i) => String(i.item_code ?? '').trim()).filter(Boolean))];
  let nonCatalogCodes: string[] = [];
  if (codes.length > 0) {
    let q = pgrestIn(sb.from('mfg_products').select('code'), 'code', codes);
    if (h.company_id != null) q = q.eq('company_id', h.company_id);
    const { data: prods, error: prodsErr } = await q;
    if (prodsErr) return [checkFailedProblem(`catalog: ${prodsErr.message}`)];
    const known = new Set(((prods ?? []) as Array<{ code: string }>).map((r) => r.code));
    nonCatalogCodes = codes.filter((c) => !known.has(c));
  }

  let venueOptional = false;
  if ((h.venue ?? '').trim() === '' && !h.venue_id) {
    const { data: reno, error: renoErr } = await sb.from('mfg_sales_orders').select('property_type').eq('doc_no', docNo).maybeSingle();
    venueOptional = !renoErr && !!(reno as { property_type?: string | null } | null)?.property_type;
  }

  return collectSoConfirmProblems({
    salespersonId: h.salesperson_id ?? null,
    agent: h.agent ?? null,
    venue: h.venue ?? null,
    venueId: h.venue_id ?? null,
    venueOptional,
    lines: lines.map((i) => ({
      itemCode: i.item_code,
      group: i.item_group,
      lineNo: i.line_no,
      description: i.description,
    })),
    nonCatalogCodes,
  });
}
