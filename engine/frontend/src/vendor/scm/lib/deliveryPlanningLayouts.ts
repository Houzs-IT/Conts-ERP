import type { LayoutSeed, StoredLayout } from "../../../lib/tableLayouts";

const BASE_ORDER: readonly string[] = [
  "delivery_message_status", "row_type", "company_code", "so_doc_no", "do",
  "so_date", "so_ref", "branding", "debtor_name", "phone", "region",
  "salesperson", "total_amount", "balance_sen", "stock_remark",
  "processing_date", "customer_delivery_date", "delivery_substatus",
  "amended_delivery_date", "amend_date_from_customer", "amend_reason",
  "house_type", "replacement_disposal", "disposal_request", "po_nos",
  "address", "postcode", "dp_remark", "do_date", "delivered_at", "wa_message", "pod", "venue",
  "warehouse", "time_range", "time_confirmed", "departure_at", "arrival_at",
  "trip_no", "lorry", "driver", "driver_ic", "driver_contact", "driver_2",
  "helper_1", "helper_2", "shipout_date", "eta_arriving_port",
  "arrives_em_warehouse_date", "em_delivery_status", "consignment_no",
  "vessel_voyage", "etd_port_klang", "bs_delivery_date", "esb_remarks",
  "bs_remarks", "ctn",
];

const EM_ORDER: readonly string[] = [
  "delivery_message_status", "row_type", "company_code", "so_doc_no", "do",
  "so_date", "so_ref", "branding", "debtor_name", "phone", "region",
  "salesperson", "total_amount", "balance_sen", "stock_remark",
  "processing_date", "customer_delivery_date", "delivery_substatus",
  "amended_delivery_date", "shipout_date", "em_delivery_status",
  "arrives_em_warehouse_date", "consignment_no", "vessel_voyage",
  "etd_port_klang", "eta_arriving_port", "bs_delivery_date", "esb_remarks",
  "bs_remarks", "ctn", "po_nos", "address", "postcode", "dp_remark", "do_date",
  "delivered_at", "wa_message", "pod", "amend_date_from_customer", "amend_reason", "house_type",
  "replacement_disposal", "disposal_request", "venue", "warehouse",
  "time_range", "time_confirmed", "departure_at", "arrival_at", "trip_no",
  "lorry", "driver", "driver_ic", "driver_contact", "driver_2", "helper_1",
  "helper_2",
];

const layout = (order: readonly string[], hidden: readonly string[]): StoredLayout => ({
  order: [...order],
  hidden: [...hidden],
  shown: [],
  widths: {},
  pinned: [],
  pinnedRight: [],
  groupBy: [],
});

export const DELIVERY_PLANNING_LAYOUT_PRESETS: LayoutSeed[] = [
  {
    id: "delivery-date",
    label: "Delivery Date",
    layout: layout(BASE_ORDER, [
      "company_code", "do_date", "delivered_at", "venue", "warehouse", "time_range",
      "time_confirmed", "departure_at", "arrival_at", "trip_no", "lorry",
      "driver", "driver_ic", "driver_contact", "driver_2", "helper_1",
      "helper_2", "shipout_date", "eta_arriving_port",
      "arrives_em_warehouse_date", "em_delivery_status", "consignment_no",
      "vessel_voyage", "etd_port_klang", "bs_delivery_date", "esb_remarks",
      "bs_remarks", "ctn",
    ]),
  },
  {
    id: "delivery-details",
    label: "Delivery Details",
    layout: layout(BASE_ORDER, [
      "company_code", "do_date", "delivered_at", "venue", "shipout_date", "eta_arriving_port",
      "arrives_em_warehouse_date", "em_delivery_status", "consignment_no",
      "vessel_voyage", "etd_port_klang", "bs_delivery_date", "esb_remarks",
      "bs_remarks", "ctn",
    ]),
  },
  {
    id: "sg-order",
    label: "SG Order",
    layout: layout(BASE_ORDER, [
      "company_code", "do_date", "delivered_at", "venue", "warehouse", "time_range",
      "time_confirmed", "departure_at", "arrival_at", "trip_no", "lorry",
      "driver", "driver_ic", "driver_contact", "driver_2", "helper_1",
      "helper_2", "eta_arriving_port", "arrives_em_warehouse_date",
      "em_delivery_status", "consignment_no", "vessel_voyage", "etd_port_klang",
      "bs_delivery_date", "esb_remarks", "bs_remarks", "ctn",
    ]),
  },
  {
    id: "em-order",
    label: "EM Order",
    layout: layout(EM_ORDER, [
      "company_code", "do_date", "delivered_at", "amend_date_from_customer", "amend_reason",
      "house_type", "replacement_disposal", "disposal_request", "venue",
      "warehouse", "time_range", "time_confirmed", "departure_at",
      "arrival_at", "trip_no", "lorry", "driver", "driver_ic",
      "driver_contact", "driver_2", "helper_1", "helper_2",
    ]),
  },
];
