type Orderable<T> = { order(col: string, opts: { ascending: boolean; nullsFirst?: boolean }): T };

export function inPoLineOrder<T extends Orderable<T>>(q: T): T {
  return q
    .order('line_no', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
}

type LineNoReader = {
  from(table: string): {
    select(cols: string): {
      eq(col: string, val: unknown): {
        order(col: string, opts: { ascending: boolean; nullsFirst?: boolean }): {
          limit(n: number): {
            maybeSingle(): PromiseLike<{ data: { line_no?: number | null } | null; error: { message: string } | null }>;
          };
        };
      };
    };
  };
};

export async function nextPoLineNo(sb: unknown, purchaseOrderId: string): Promise<number> {
  const { data, error } = await (sb as LineNoReader)
    .from('purchase_order_items')
    .select('line_no')
    .eq('purchase_order_id', purchaseOrderId)
    .order('line_no', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`nextPoLineNo: could not read the PO's line order: ${error.message}`);
  const max = data?.line_no;
  return typeof max === 'number' && Number.isFinite(max) ? max + 1 : 1;
}

export function stampPoLineNos<T extends object>(rows: readonly T[], startAt: number): Array<T & { line_no: number }> {
  return rows.map((r, i) => ({ ...r, line_no: startAt + i }));
}

export interface SourceSoLineOrder {
  soDocNo: string | null | undefined;
  soLineNo: number | null | undefined;
}

export function sortBySourceSoLine<T extends SourceSoLineOrder>(lines: readonly T[]): T[] {
  return lines
    .map((l, i) => ({ l, i }))
    .sort((a, b) => {
      const da = a.l.soDocNo ?? '';
      const db = b.l.soDocNo ?? '';
      if (da !== db) return da < db ? -1 : 1;
      const na = typeof a.l.soLineNo === 'number' && Number.isFinite(a.l.soLineNo) ? a.l.soLineNo : null;
      const nb = typeof b.l.soLineNo === 'number' && Number.isFinite(b.l.soLineNo) ? b.l.soLineNo : null;
      if (na !== null && nb !== null && na !== nb) return na - nb;
      return a.i - b.i;
    })
    .map((e) => e.l);
}
