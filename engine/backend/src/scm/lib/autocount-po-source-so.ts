import type { SupabaseClient } from '@supabase/supabase-js';
import { soReference } from '../../services/autocount-writeback';
import { poSourceSoNos } from '../shared/po-transfer-shape';
import { readOrThrow } from './autocount-read';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the client type autocount-outbox.ts hands in (its own Sb)
type Sb = SupabaseClient<any, any, any>;

export type PoSourceSo = { ref: string | null; source_so_no: string | null };

type SoHead = { doc_no: string; ref: string | null; customer_so_no: string | null; linked_ac_docno: string | null };

export async function readPoSourceSo(sb: Sb, poId: string): Promise<PoSourceSo> {
  const items = await readOrThrow('purchase_order_items',
    sb.from('purchase_order_items').select('so_item_id').eq('purchase_order_id', poId));
  const soItemIds = [...new Set(((items as Array<{ so_item_id: string | null }> | null) ?? [])
    .map((r) => r.so_item_id).filter((v): v is string => !!v))];
  if (!soItemIds.length) return { ref: null, source_so_no: null };

  const soLines = await readOrThrow('mfg_sales_order_items',
    sb.from('mfg_sales_order_items').select('doc_no').in('id', soItemIds));
  const docNos = [...new Set(((soLines as Array<{ doc_no: string | null }> | null) ?? [])
    .map((r) => r.doc_no).filter((v): v is string => !!v))];
  if (!docNos.length) return { ref: null, source_so_no: null };

  const heads = ((await readOrThrow('mfg_sales_orders',
    sb.from('mfg_sales_orders').select('doc_no, ref, customer_so_no, linked_ac_docno').in('doc_no', docNos))) as SoHead[] | null) ?? [];
  const source_so_no = poSourceSoNos(heads.map((h) => h.linked_ac_docno ?? h.doc_no));
  const ref = heads.length === 1 ? soReference(heads[0]) : null;
  return { ref, source_so_no };
}
