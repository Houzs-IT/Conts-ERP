// Conts only (Dream Crafter AI Connector help): the engine's own screens, as staff reach them from Property OS's
// sidebar (src/lib/navigation.ts SUPPLY groups; the frame address from src/lib/scmEngine.ts ENGINE_PATH). Each screen
// names its engine route (engine/frontend/src/routing/routeManifest.ts: the help test checks every one still exists),
// what it is for, its main buttons, and which write actions do the same thing through the connector.

export interface ScreenAction {
  label: string;
  does: string;
  /** The catalog action (or quick-action tool) that does this through the connector. */
  actionId?: string;
  tool?: string;
}

export interface EngineScreen {
  /** Engine route (routeManifest STAFF_ROUTE_PATTERNS). */
  engine: string;
  /** Property OS menu address that shows it, and its sidebar path. */
  menu: string;
  sidebar: string;
  title: string;
  purpose: string;
  keywords: string[];
  /** The write module (switch) its changes belong to. */
  module: string;
  actions: ScreenAction[];
}

export const ENGINE_SCREENS: readonly EngineScreen[] = [
  {
    engine: "/assr", menu: "/service/cases", sidebar: "SERVICE CASES > Service cases", title: "Service cases", module: "service_cases",
    purpose: "Every after-sales service case: the customer's complaint, its stage, notes, the supplier return and the logistics to fix it.",
    keywords: ["service", "case", "after sales", "complaint", "warranty", "assr", "repair"],
    actions: [
      { label: "Add note", does: "Adds a note to the case log (service, customer, supplier or sales).", tool: "add_service_case_note", actionId: "assr_id_notes_post" },
      { label: "Move stage", does: "Moves the case to its next stage; completing it emails the customer a survey.", tool: "move_service_case", actionId: "assr_id_transition_post" },
      { label: "Archive", does: "Hides the case from the lists.", actionId: "assr_id_archive_post" },
    ],
  },
  {
    engine: "/my-cases", menu: "/service/my-cases", sidebar: "SERVICE CASES > My cases", title: "My cases", module: "service_cases",
    purpose: "The service cases assigned to you.", keywords: ["my cases", "assigned", "my service"], actions: [],
  },
  {
    engine: "/renovation/projects", menu: "/projects/list", sidebar: "PROJECTS > Projects", title: "Renovation projects", module: "renovation",
    purpose: "Every renovation project: its stages, trade tasks, procurement, site visits, defects and handover.",
    keywords: ["renovation", "project", "site", "stage", "reno", "job"],
    actions: [
      { label: "Start stage", does: "Starts one stage of the project.", tool: "start_project_stage", actionId: "renovation_id_stages_key_start_post" },
      { label: "Complete stage", does: "Marks a stage done (refused while it has blockers).", tool: "complete_project_stage", actionId: "renovation_id_stages_key_complete_post" },
      { label: "Add note", does: "Adds a dated note to the project's timeline.", tool: "add_project_note", actionId: "renovation_id_timeline_notes_post" },
      { label: "On hold", does: "Flags the project on hold or in defect.", tool: "set_project_hold", actionId: "renovation_id_hold_post" },
      { label: "Clear hold", does: "Takes the project off hold.", tool: "clear_project_hold", actionId: "renovation_id_hold_clear_post" },
      { label: "Start task / Done", does: "Starts or completes a trade task.", tool: "complete_trade_task", actionId: "renovation_trade_tasks_taskid_complete_post" },
    ],
  },
  {
    engine: "/renovation/calendar", menu: "/projects/calendar", sidebar: "PROJECTS > Calendar", title: "Project calendar", module: "renovation",
    purpose: "Site work, visits and deliveries of every renovation project on a calendar.", keywords: ["calendar", "schedule", "site visit"], actions: [],
  },
  {
    engine: "/renovation/defects", menu: "/projects/defects", sidebar: "PROJECTS > Defects", title: "Defects", module: "renovation",
    purpose: "Snags and defects reported on renovation projects, and their closing.", keywords: ["defect", "snag", "touch up", "rectify"],
    actions: [
      { label: "Add defect", does: "Reports a defect on a project.", tool: "add_project_defect", actionId: "renovation_id_snags_post" },
      { label: "Close", does: "Closes a fixed defect.", tool: "close_project_defect", actionId: "renovation_snags_defectid_close_post" },
    ],
  },
  {
    engine: "/renovation/handover-checklists", menu: "/projects/handover-checklists", sidebar: "PROJECTS > Handover checklists", title: "Handover checklists", module: "renovation",
    purpose: "The checklists walked at handover and their results.", keywords: ["handover", "checklist", "key handover"], actions: [],
  },
  {
    engine: "/scm/renovation/quotations", menu: "/sales/quotations", sidebar: "SUPPLY CHAIN > Sales order > Quotations", title: "Quotations", module: "renovation",
    purpose: "Renovation quotations for customers, their versions and conversion to a sales order.", keywords: ["quotation", "quote", "estimate", "qt"], actions: [],
  },
  {
    engine: "/scm/sales-orders", menu: "/sales/orders", sidebar: "SUPPLY CHAIN > Sales order > Sales orders", title: "Sales orders", module: "sales",
    purpose: "Customer sales orders: lines, payments and deposits, delivery dates, status and hold.", keywords: ["sales order", "so", "order", "customer order", "deposit"],
    actions: [
      { label: "Hold", does: "Puts the order on hold or releases it, with a reason.", tool: "hold_sales_order", actionId: "scm_mfg_sales_orders_docno_hold_patch" },
      { label: "Status", does: "Moves the order to another status (high risk: it can cancel or close it).", actionId: "scm_mfg_sales_orders_docno_status_patch" },
    ],
  },
  {
    engine: "/scm/amendments", menu: "/sales/amendments", sidebar: "SUPPLY CHAIN > Sales order > VO", title: "Variation orders (VO)", module: "sales",
    purpose: "Changes to a confirmed sales order (variation orders) and their approval.", keywords: ["vo", "variation order", "amendment", "change order"], actions: [],
  },
  {
    engine: "/scm/delivery-orders", menu: "/sales/delivery-orders", sidebar: "SUPPLY CHAIN > Sales order > Delivery orders", title: "Delivery orders", module: "delivery",
    purpose: "Delivery orders raised from sales orders: what goes out, when, the crew, status and proof of delivery.", keywords: ["delivery order", "do", "delivery", "dispatch", "pod"],
    actions: [
      { label: "Hold", does: "Puts the delivery order on hold or releases it.", tool: "hold_delivery_order", actionId: "scm_delivery_orders_mfg_id_hold_patch" },
      { label: "Status", does: "Moves the delivery order to another status (high risk: it can cancel it).", tool: "set_delivery_order_status", actionId: "scm_delivery_orders_mfg_id_status_patch" },
    ],
  },
  {
    engine: "/scm/sales-invoices", menu: "/sales/invoices", sidebar: "SUPPLY CHAIN > Sales order > Sales invoices", title: "Sales invoices", module: "accounting",
    purpose: "Invoices to customers (money: every change is high risk).", keywords: ["sales invoice", "invoice", "si", "bill customer"], actions: [],
  },
  {
    engine: "/scm/delivery-returns", menu: "/sales/returns", sidebar: "SUPPLY CHAIN > Sales order > Delivery returns", title: "Delivery returns", module: "sales",
    purpose: "Goods coming back from a customer after delivery.", keywords: ["return", "delivery return", "dr", "goods return"], actions: [],
  },
  {
    engine: "/scm/consignment-orders", menu: "/consignment/order", sidebar: "SUPPLY CHAIN > Consignment > Consignment order", title: "Consignment orders", module: "consignment",
    purpose: "Stock placed with a customer or showroom on consignment.", keywords: ["consignment", "consignment order"], actions: [],
  },
  {
    engine: "/scm/products", menu: "/procurement/products", sidebar: "SUPPLY CHAIN > Procurement > Products", title: "Products", module: "products",
    purpose: "The product catalogue: codes, descriptions, photos, prices.", keywords: ["product", "item", "sku", "catalogue", "price"], actions: [],
  },
  {
    engine: "/scm/suppliers", menu: "/procurement/suppliers", sidebar: "SUPPLY CHAIN > Procurement > Suppliers", title: "Suppliers", module: "purchasing",
    purpose: "Suppliers and their details, terms and contacts.", keywords: ["supplier", "vendor", "creditor"], actions: [],
  },
  {
    engine: "/scm/mrp", menu: "/procurement/mrp", sidebar: "SUPPLY CHAIN > Procurement > MRP · stock status", title: "MRP", module: "purchasing",
    purpose: "What sales orders need against stock and open purchase orders, and what to order.", keywords: ["mrp", "shortage", "what to order", "stock status"], actions: [],
  },
  {
    engine: "/scm/purchase-orders", menu: "/procurement/purchase-orders", sidebar: "SUPPLY CHAIN > Procurement > Purchase orders", title: "Purchase orders", module: "purchasing",
    purpose: "Orders to suppliers: lines, expected dates, sending, confirming, hold and cancellation requests.", keywords: ["purchase order", "po", "order supplier", "buy"],
    actions: [
      { label: "Hold", does: "Puts the purchase order on hold or releases it.", tool: "hold_purchase_order", actionId: "scm_mfg_purchase_orders_id_hold_patch" },
      { label: "Send to supplier", does: "Emails the purchase order to the supplier (high risk: it leaves the company).", actionId: "scm_mfg_purchase_orders_id_send_to_supplier_post" },
    ],
  },
  {
    engine: "/scm/po-amendments", menu: "/procurement/po-amendments", sidebar: "SUPPLY CHAIN > Procurement > PO amendments", title: "PO amendments", module: "purchasing",
    purpose: "Changes to purchase orders already sent.", keywords: ["po amendment", "change po"], actions: [],
  },
  {
    engine: "/scm/cancel-requests", menu: "/procurement/cancellations", sidebar: "SUPPLY CHAIN > Procurement > Cancellation requests", title: "Cancellation requests", module: "purchasing",
    purpose: "Requests to cancel sales or purchase orders, waiting for approval.", keywords: ["cancel", "cancellation", "cancel request"], actions: [],
  },
  {
    engine: "/scm/grns", menu: "/procurement/goods-received", sidebar: "SUPPLY CHAIN > Procurement > Goods receipt", title: "Goods received (GRN)", module: "purchasing",
    purpose: "Goods received from suppliers against purchase orders; posting puts them into stock.", keywords: ["grn", "goods received", "receive", "receipt of goods"], actions: [],
  },
  {
    engine: "/scm/purchase-invoices", menu: "/procurement/purchase-invoices", sidebar: "SUPPLY CHAIN > Procurement > Purchase invoices", title: "Purchase invoices", module: "accounting",
    purpose: "Supplier invoices matched to goods received (money: every change is high risk).", keywords: ["purchase invoice", "pi", "supplier invoice", "bill"], actions: [],
  },
  {
    engine: "/scm/purchase-returns", menu: "/procurement/purchase-returns", sidebar: "SUPPLY CHAIN > Procurement > Purchase returns", title: "Purchase returns", module: "purchasing",
    purpose: "Goods sent back to a supplier.", keywords: ["purchase return", "return to supplier"], actions: [],
  },
  {
    engine: "/scm/stock-transfers", menu: "/procurement/stock-transfers", sidebar: "SUPPLY CHAIN > Warehouse > Transfers", title: "Stock transfers", module: "inventory",
    purpose: "Moving stock between warehouses.", keywords: ["transfer", "stock transfer", "move stock"], actions: [],
  },
  {
    engine: "/scm/stock-takes", menu: "/procurement/stock-takes", sidebar: "SUPPLY CHAIN > Warehouse > Stock take", title: "Stock take", module: "inventory",
    purpose: "Counting stock and posting the differences.", keywords: ["stock take", "stock count", "cycle count"], actions: [],
  },
  {
    engine: "/scm/delivery-planning", menu: "/transport/planning", sidebar: "SUPPLY CHAIN > Transportation > Delivery planning", title: "Delivery planning", module: "delivery",
    purpose: "Planning deliveries into trips, lorries and days.", keywords: ["delivery planning", "trip", "lorry", "route", "schedule delivery"], actions: [],
  },
  {
    engine: "/scm/renovation/packages", menu: "/sales/packages", sidebar: "SUPPLY CHAIN > Sales order > Packages", title: "Packages", module: "renovation",
    purpose: "The packages (a whole unit, by area) and kits of items that renovation sales orders are built from.", keywords: ["package", "kit", "bundle"], actions: [],
  },
  {
    engine: "/scm/hinlim-stock", menu: "/procurement/hinlim-stock", sidebar: "SUPPLY CHAIN > Procurement > Hinlim stock status", title: "Hinlim stock status", module: "inventory",
    purpose: "Hin Lim's items: how many it has on hand and how many are coming on its open purchase orders.", keywords: ["hinlim", "hin lim", "hinlim stock"], actions: [],
  },
  {
    engine: "/scm/production-orders", menu: "/production/production-orders", sidebar: "SUPPLY CHAIN > Production > Production orders", title: "Production orders", module: "purchasing",
    purpose: "The list of production orders: their status and what is still on order and not yet received.", keywords: ["production order", "production", "factory"], actions: [],
  },
  {
    engine: "/scm/sku-composition", menu: "/production/sku-composition", sidebar: "SUPPLY CHAIN > Production > SKU composition", title: "SKU composition", module: "purchasing",
    purpose: "Which raw materials one unit of a product uses, and how many.", keywords: ["composition", "raw material", "bill of materials"], actions: [],
  },
  {
    engine: "/scm/loading-list", menu: "/procurement/loading-list", sidebar: "SUPPLY CHAIN > Warehouse > Loading list", title: "Loading list", module: "delivery",
    purpose: "Delivery orders waiting to be loaded: the items, quantities, destination and lorry. It shows no prices.", keywords: ["loading", "load lorry", "what to load"], actions: [],
  },
  {
    engine: "/scm/warehouses", menu: "/procurement/warehouses", sidebar: "SUPPLY CHAIN > Warehouse > Warehouses", title: "Warehouses", module: "inventory",
    purpose: "The places stock is kept: adding one, or switching off one no longer used.", keywords: ["warehouses", "store", "location"], actions: [],
  },
  {
    engine: "/scm/warehouses/racks", menu: "/procurement/racks", sidebar: "SUPPLY CHAIN > Warehouse > Racks & bins", title: "Racks and bins", module: "inventory",
    purpose: "What sits on which rack, putting goods in and taking them out, and the history of those moves.", keywords: ["rack", "bin", "shelf"], actions: [],
  },
  {
    engine: "/scm/inventory", menu: "/procurement/stock", sidebar: "SUPPLY CHAIN > Warehouse > Stock", title: "Inventory", module: "inventory",
    purpose: "Stock balance of every item by warehouse, the record of stock coming in and going out, and its cost.", keywords: ["inventory", "stock balance", "how many in stock"], actions: [],
  },
  {
    engine: "/scm/stock-adjustments", menu: "/procurement/adjustments", sidebar: "SUPPLY CHAIN > Warehouse > Stock adjustments", title: "Stock adjustments", module: "inventory",
    purpose: "Hand corrections to stock (damage, loss, found items, recounts), one numbered document each.", keywords: ["stock adjustment", "write off", "damaged stock"], actions: [],
  },
  {
    engine: "/scm/dp-orders", menu: "/transport/dp-orders", sidebar: "SUPPLY CHAIN > Transportation > DP orders", title: "DP orders", module: "delivery",
    purpose: "Every delivery planning order of any status, to schedule or cancel.", keywords: ["dp order", "dp orders"], actions: [],
  },
  {
    engine: "/scm/auto-schedule", menu: "/transport/delivery-dates", sidebar: "SUPPLY CHAIN > Transportation > Delivery date arrangement", title: "Delivery date arrangement", module: "delivery",
    purpose: "Choosing the delivery date of orders that are waiting, with proposed dates grouped by area.", keywords: ["delivery date", "arrange date", "propose dates"], actions: [],
  },
  {
    engine: "/scm/trips", menu: "/transport/delivery-times", sidebar: "SUPPLY CHAIN > Transportation > Delivery time arrangement", title: "Delivery time arrangement", module: "delivery",
    purpose: "Putting a delivery day's orders in the order they will be visited, area by area.", keywords: ["delivery time", "stop order", "sequence"], actions: [],
  },
  {
    engine: "/scm/fleet-day", menu: "/transport/last-mile", sidebar: "SUPPLY CHAIN > Transportation > Last mile delivery", title: "Last mile delivery", module: "delivery",
    purpose: "The day's trips: which lorry, driver and helper take each one, and how far the drops have got.", keywords: ["last mile", "driver", "crew", "helper"], actions: [],
  },
  {
    engine: "/scm/payment-vouchers", menu: "/supply/finance/payment-vouchers", sidebar: "FINANCE > Suppliers > Payment vouchers", title: "Payment vouchers", module: "accounting",
    purpose: "Money paid out: supplier payments, other vouchers and customer refunds (money: every change is high risk).", keywords: ["payment voucher", "pay supplier", "refund"], actions: [],
  },
  {
    engine: "/scm/receipts", menu: "/supply/finance/money-received", sidebar: "FINANCE > Collections > Money received", title: "Receipts", module: "accounting",
    purpose: "Money received in a month: general receipts raised here, with other-debtor and customer receipts shown to read.", keywords: ["receipt", "money received", "collection"], actions: [],
  },
];
