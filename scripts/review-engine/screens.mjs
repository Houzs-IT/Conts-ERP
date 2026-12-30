// Every supply chain and mail screen on the phone, with the list calls it makes as it opens with its own default
// filters, and the key that must hold at least one row ('': the whole answer; null: only that it answers). `{today}` and `{year}` are filled in when the test runs.
// src/lib/storeReviewEngineData.test.mjs fails when the phone menu gains a screen that is not listed here.
export const SCREENS = {
  '/mail-center': [['/api/mail-center/threads?status=open&page=1&pageSize=50', 'threads']],
  '/team?tab=mail2': [['/api/mail-center/addresses?manage=1', ''], ['/api/mail-center/mail-host/requests', 'requests']],
  '/scm/my-commission': [['/api/scm/commission?mine=1', 'rows']],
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

/** What a screen must never say, whatever it is: a refusal, a failure, or an empty list. */
export const REFUSED = /cannot open|could not (be )?load(ed)?|something went wrong|could not find this page|not allowed|\bAll \(0\)/i;

const has = (show, empty) => ({ show, empty });

/** The phone walk (screens-walk.mjs): what each screen shows as it opens, an invented record from seed.mjs, and the
 *  empty message it must not show. `tabs` are tapped by their words and judged the same way. */
export const WALK = {
  '/mail-center': has(/Sample enquiry about a kitchen/),
  '/team?tab=mail2': has(/hello@example\.com/),
  '/scm/my-commission': has(/SO-DEMO-0001/, /Nothing to claim/i),
  '/assr?view=cases': has(/ASSR-DEMO-1/),
  '/assr?view=metrics': has(/Sam Placeholder/),
  '/assr?view=settings': has(/Fitting/),
  '/my-cases': has(/ASSR-DEMO-1/),
  '/renovation/projects': has(/Sample Heights A-10-01/i),
  '/renovation/calendar': {
    ...has(/Sample Heights/, /nothing due|No deadlines/i),
    tabs: { Progress: has(/Sample Heights/, /No projects\./), Calendar: has(/Sample Heights/, /Nothing planned/) },
  },
  '/renovation/defects': has(/Cabinet door needs adjusting/),
  '/renovation/handover-checklists': has(/Demo handover checklist/),
  // `opens`: the row tapped and what the record must then show. Here, the report buttons under another person's note.
  '/projects?view=finances': { ...has(/Demo home fair/), opens: { 'Demo home fair': has(/Report message\s+Report this person/, /undefined/) } },
  '/projects?view=maintenance': has(/BRANDS\s+1\b/),
  '/scm/renovation/quotations': has(/QT-DEMO-1/),
  '/scm/sales-orders': has(/SO-DEMO-0001/),
  '/scm/renovation/packages': has(/DEMO-PACK/),
  '/scm/amendments': has(/SO-DEMO-0002/),
  '/scm/delivery-orders': has(/DO-DEMO-0001/),
  '/scm/sales-invoices': has(/SI-DEMO-0001/),
  '/scm/delivery-returns': has(/DR-DEMO-0001/),
  '/scm/products': has(/DEMO-CAB-1/),
  '/scm/suppliers': has(/Example Supplies/),
  '/scm/mrp': has(/DEMO-BOARD/),
  '/scm/hinlim-stock': has(/DEMO-H1/),
  '/scm/purchase-orders': has(/PO-DEMO-0001/),
  '/scm/po-amendments': has(/POA-DEMO-1/),
  '/scm/cancel-requests': has(/PO-DEMO-0001/),
  '/scm/grns': has(/GRN-DEMO-0001/),
  '/scm/purchase-invoices': has(/PI-DEMO-0001/),
  '/scm/purchase-returns': has(/PR-DEMO-0001/),
  '/scm/production-orders': has(/MO-DEMO-0001/),
  '/scm/sku-composition': has(/DEMO-CAB-1/),
  '/scm/draft-delivery': has(/DO-DEMO-0003/),
  '/scm/delivery-planning': has(/Sam Placeholder/),
  '/scm/dp-orders': has(/DP-DEMO-0001/),
  '/scm/auto-schedule': has(/Sam Placeholder/),
  '/scm/trips': has(/Sam Placeholder/, /No date-confirmed orders|No orders this day|Time arranged \(0\)/),
  '/scm/fleet-day': has(/Demo Driver/),
  '/scm/loading-list': has(/DEMO-CAB-1/),
  '/scm/warehouses': has(/DEMO-WH/),
  '/scm/warehouses/racks': has(/OCCUPIED\s+1\b/, /No racks/i),
  '/scm/inventory': has(/DEMO-CAB-1/),
  '/scm/stock-adjustments': has(/ADJ-DEMO-1/),
  '/scm/stock-transfers': has(/ST-DEMO-1/),
  '/scm/stock-takes': has(/TAKE-DEMO-1/),
};
