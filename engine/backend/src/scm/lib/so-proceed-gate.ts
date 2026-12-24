import {
  collectProceedGateProblems,
  collectProcessingGateProblems,
  proceedGateUnmetBody,
  type SaveProblem,
} from '../shared/so-save-problems';
import { findColourKivLines, findIncompleteVariantLines } from './so-variant-check';

export async function soDepositFacts(
  sb: any,
  docNo: string,
): Promise<{ paidSen: number; totalSen: number }> {
  const [{ data: totRow }, { data: pays }] = await Promise.all([
    sb.from('mfg_sales_orders').select('local_total_sen').eq('doc_no', docNo).maybeSingle(),
    sb.from('mfg_sales_order_payments').select('amount_sen').eq('so_doc_no', docNo),
  ]);
  return {
    totalSen: Number((totRow as { local_total_sen?: number } | null)?.local_total_sen ?? 0),
    paidSen: ((pays ?? []) as Array<{ amount_sen?: number | null }>)
      .reduce((s, p) => s + Number(p.amount_sen ?? 0), 0),
  };
}

export async function soProceedGateBlocked(
  sb: any,
  docNo: string,
  eff: {
    customerName?: string | null;
    address1?: string | null; postcode?: string | null; deliveryDate?: string | null;
  },
  /* Picks the deposit fraction (Houzs 30% / 2990 50%). Absent falls back to the
     looser 30% — see processingDateThresholdFor for why never the stricter. */
  companyCode?: string | null,
): Promise<ReturnType<typeof proceedGateUnmetBody> | null> {
  const { paidSen, totalSen } = await soDepositFacts(sb, docNo);
  const problems = collectProceedGateProblems({
    hasCustomerName: !!eff.customerName?.trim(),
    hasAddress: !!eff.address1?.trim(),
    hasPostcode: !!eff.postcode?.trim(),
    hasDeliveryDate: !!eff.deliveryDate?.trim(),
    paidSen,
    totalSen,
    companyCode,
  });
  return problems.length === 0 ? null : proceedGateUnmetBody(problems);
}

export async function soProcessingDateProblemsForDoc(
  sb: any,
  docNo: string,
  procDate: string,
  header: {
    customerName?: string | null;
    address1?: string | null; postcode?: string | null; deliveryDate?: string | null;
  },
): Promise<SaveProblem[]> {
  const { data: liveItems, error: itemsError } = await sb.from('mfg_sales_order_items')
    .select('id, item_code, item_group, variants, cancelled').eq('doc_no', docNo);
  if (itemsError) {
    return [{
      code: 'so_lines_unreadable',
      message: 'The order lines could not be read, so this Processing Date was not set. Try again in a moment.',
      field: 'Processing Date',
    }];
  }
  const lines = ((liveItems ?? []) as Array<{
    id: string; item_code: string; item_group: string;
    variants: Record<string, unknown> | null; cancelled: boolean;
  }>)
    .filter((it) => !it.cancelled)
    .map((it) => ({ id: it.id, itemCode: it.item_code, group: it.item_group, variants: it.variants }));
  return collectProcessingGateProblems({
    procDate,
    delivDate: String(header.deliveryDate ?? '').slice(0, 10) || null,
    todayMY: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10),
    variantOffenders: findIncompleteVariantLines(lines),
    kivOffenders: findColourKivLines(lines),
    completeness: {
      hasCustomerName: !!header.customerName?.trim(),
      hasAddress: !!header.address1?.trim(),
      hasPostcode: !!header.postcode?.trim(),
    },
  });
}
