import { makeHoldHandler, type HoldRouteConfig } from '../lib/document-hold-route';

export type HoldDocument = 'so' | 'po' | 'grn' | 'pi' | 'do';

const CONFIGS: Record<HoldDocument, HoldRouteConfig> = {
  so:  { table: 'mfg_sales_orders',   keyColumn: 'doc_no', param: 'docNo', responseKey: 'salesOrder',      echoColumns: 'status' },
  po:  { table: 'purchase_orders',    keyColumn: 'id',     param: 'id',    responseKey: 'purchaseOrder',   echoColumns: 'po_number, status' },
  grn: { table: 'grns',               keyColumn: 'id',     param: 'id',    responseKey: 'grn',             echoColumns: 'grn_number, status' },
  pi:  { table: 'purchase_invoices',  keyColumn: 'id',     param: 'id',    responseKey: 'purchaseInvoice', echoColumns: 'invoice_number, status' },
  do:  { table: 'delivery_orders',    keyColumn: 'id',     param: 'id',    responseKey: 'deliveryOrder',   echoColumns: 'do_number, status' },
};

const PATHS: Record<HoldDocument, string> = {
  so: '/:docNo/hold', po: '/:id/hold', grn: '/:id/hold', pi: '/:id/hold', do: '/:id/hold',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- five distinct Hono generic instantiations share this mount; see the note above
export function mountHoldRoute(router: any, doc: HoldDocument): void {
  router.patch(PATHS[doc], makeHoldHandler(CONFIGS[doc]));
}
