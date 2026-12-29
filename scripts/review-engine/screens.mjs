// Every supply chain and mail screen on the phone, with the list calls it makes as it opens with its own default
// filters, and the key that must hold at least one row ('': the whole answer; null: only that it answers). `{today}` and `{year}` are filled in when the test runs.
// screens.test.mjs fails when the phone menu gains a screen that is not listed here.
export const SCREENS = {
  '/mail-center': [['/api/mail-center/threads?status=open&page=1&pageSize=50', 'threads']],
  '/team?tab=mail2': [['/api/mail-center/addresses?manage=1', ''], ['/api/mail-center/mail-host/requests', 'requests']],
  '/scm/my-commission': [['/api/scm/commission', 'rows']],
  '/assr?view=cases': [['/api/assr?page=1&per_page=30&sort_by=assr_no&sort_dir=desc', 'data']],
  '/assr?view=metrics': [['/api/assr/summary?since_days=90', 'total'], ['/api/assr/metrics?since_days=90', null]],
  '/assr?view=settings': ['resolution-methods', 'issue-categories', 'product-categories', 'ncr-categories', 'priorities']
    .map((k) => [`/api/assr/lookups/${k}?include_inactive=1`, 'data']),
  '/my-cases': [['/api/assr/my-cases', 'cases']],
  '/renovation/projects': [['/api/renovation/board-rows', 'data'], ['/api/beta/board', 'projects']],
  '/renovation/calendar': [['/api/beta/board', 'events']],
  '/renovation/defects': [['/api/beta/defect-queue', 'defects']],
  '/renovation/handover-checklists': [['/api/beta/handover-templates?all=1', 'templates']],
  '/projects?view=finances': [['/api/projects/finance/by-project?date_from={year}-01-01&date_to={year}-12-31&page=1&per_page=50', 'data']],
  '/projects?view=maintenance': ['brands?full=1&include_inactive=1', 'event-types?include_inactive=1', 'contractors', 'organizers', 'venues', 'cost-rates', 'checklist-templates']
    .map((k) => [`/api/projects/${k}`, 'data']),
  '/scm/renovation/quotations': [['/api/scm/renovation/quotations', 'quotations']],
  '/scm/sales-orders': [['/api/scm/mfg-sales-orders?page=0&pageSize=30&sort=so_date%3Adesc', 'salesOrders']],
  '/scm/renovation/packages': [['/api/scm/renovation/packages', 'packages']],
  '/scm/amendments': [['/api/scm/so-amendments', 'amendments']],
  '/scm/delivery-orders': [['/api/scm/delivery-orders-mfg?page=0&pageSize=30', 'deliveryOrders']],
  '/scm/sales-invoices': [['/api/scm/sales-invoices?page=0&pageSize=30', 'salesInvoices']],
  '/scm/delivery-returns': [['/api/scm/delivery-returns?page=0&pageSize=30', 'deliveryReturns']],
  '/scm/products': [['/api/scm/mfg-products?page=0&pageSize=30&sort=name%3Aasc', 'products']],
  '/scm/suppliers': [['/api/scm/suppliers?page=0&pageSize=30', 'suppliers']],
  '/scm/mrp': [['/api/scm/mrp?includeUndated=false', 'skus']],
  '/scm/hinlim-stock': [['/api/scm/hinlim-stock', 'rows']],
  '/scm/purchase-orders': [['/api/scm/mfg-purchase-orders?page=0&pageSize=30', 'purchaseOrders']],
  '/scm/po-amendments': [['/api/scm/po-amendments', 'amendments']],
  '/scm/cancel-requests': [['/api/scm/cancel-requests?scope=open', 'requests']],
  '/scm/grns': [['/api/scm/grns?page=0&pageSize=30', 'grns']],
  '/scm/purchase-invoices': [['/api/scm/purchase-invoices?page=0&pageSize=30', 'purchaseInvoices']],
  '/scm/purchase-returns': [['/api/scm/purchase-returns?page=0&pageSize=30', 'purchaseReturns']],
  '/scm/production-orders': [['/api/scm/production-orders', 'purchaseOrders']],
  '/scm/sku-composition': [['/api/scm/production-orders/sku-composition', 'rows']],
  '/scm/draft-delivery': [['/api/scm/production-orders/draft-deliveries', 'jobs']],
  '/scm/delivery-planning': [['/api/scm/delivery-planning?region=ALL&state=ALL', 'orders']],
  '/scm/dp-orders': [['/api/scm/dp-orders', 'dpOrders']],
  '/scm/auto-schedule': [['/api/scm/delivery-planning?state=PENDING_SCHEDULE', 'orders']],
  '/scm/trips': [['/api/scm/trips', 'trips']],
  '/scm/fleet-day': [['/api/scm/trips/day?date={today}', 'trips'], ['/api/scm/trips/packing?date={today}', 'lists']],
  '/scm/loading-list': [['/api/scm/loading-list?status=to_load', 'deliveryOrders']],
  '/scm/warehouses': [['/api/scm/warehouse', 'warehouses']],
  '/scm/warehouses/racks': [['/api/scm/warehouse/cross-company', 'racks']],
  '/scm/inventory': [['/api/scm/inventory?showAll=true', 'balances']],
  '/scm/stock-adjustments': [['/api/scm/inventory/adjustments', 'adjustments']],
  '/scm/stock-transfers': [['/api/scm/stock-transfers', 'transfers']],
  '/scm/stock-takes': [['/api/scm/stock-takes', 'takes']],
};

/** The phone's two My claims entries read these (through Property OS to the engine's /api/claims-forward). The field
 *  sign-ins keep no float, and only office staff review renovation claims. */
export const CLAIMS = {
  office: [['/me', 'userId'], ['/receipts', 'receipts'], ['/requests', 'requests'], ['/float', 'receipts'], ['/reno-review', 'requests']],
  cleaner: [['/me', 'userId'], ['/receipts', 'receipts'], ['/requests', 'requests']],
  technician: [['/me', 'userId'], ['/receipts', 'receipts'], ['/requests', 'requests']],
};
