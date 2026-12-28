import { LOCATION_MAP } from "../services/autocount-master-maps";
import { bookSpellingOrOwn } from "../services/autocount-writeback";
import { sheetRegion, type DeliverySheetRecord } from "./delivery-sheet-feed";

export type AssrLegKind = "INSPECT" | "PICKUP" | "DELIVERY";

export type AssrFeedRow = {
  assr_no: string;
  doc_no: string | null;
  complained_date: string | null;
  ref_no: string | null;
  po_no: string | null;
  status: string | null;
  customer_name: string | null;
  phone: string | null;
  location: string | null;
  sales_agent: string | null;
  delivery_order: string | null;
  addr1: string | null;
  addr2: string | null;
  addr3: string | null;
  addr4: string | null;
  inspection_by: string | null;
  inspection_visit_at: string | null;
  pickup_by: string | null;
  customer_pickup_at: string | null;
  delivery_by: string | null;
  do_date: string | null;
  last_modified_text: string;
};

export type AssrLegRecord = DeliverySheetRecord & { Kind: AssrLegKind };

export const FEED_ASSR_LEGS_SQL = `
SELECT assr_no,
       doc_no,
       complained_date,
       ref_no,
       po_no,
       status,
       customer_name,
       phone,
       location,
       sales_agent,
       delivery_order,
       addr1, addr2, addr3, addr4,
       inspection_by, inspection_visit_at,
       pickup_by, customer_pickup_at,
       delivery_by, do_date,
       updated_at::text AS last_modified_text
  FROM assr_cases
 WHERE company_id = ?1
   AND closed_at IS NULL
   AND archived_at IS NULL
   AND (
        (inspection_by = 'own'      AND inspection_visit_at IS NOT NULL) OR
        (pickup_by     = 'customer' AND customer_pickup_at  IS NOT NULL) OR
        (delivery_by   = 'own'      AND do_date             IS NOT NULL)
       )
   AND updated_at::timestamptz > ?2::timestamptz
 ORDER BY updated_at::timestamptz, assr_no
 LIMIT ?3`;

const blankToNull = (v: string | null | undefined): string | null => {
  const s = (v ?? "").trim();
  return s ? s : null;
};

function legBase(row: AssrFeedRow): Omit<AssrLegRecord, "Kind" | "DocNo" | "TransferTo" | "Remark2" | "SalesExemptionExpiryDate"> {
  const salesLocation = bookSpellingOrOwn(row.location, LOCATION_MAP);
  const addr3 = blankToNull(row.addr3);
  return {
    ErpDocNo: row.assr_no,
    DocDate: blankToNull(row.complained_date),
    Ref: null,
    SOUDF_BRANDING: null,
    DebtorName: blankToNull(row.customer_name),
    Phone1: blankToNull(row.phone),
    SalesLocation: salesLocation,
    SalesAgent: blankToNull(row.sales_agent),
    Total: 0,
    SOUDF_BALANCE: 0,
    SOUDF_PDate: null,
    Remark4: null,
    Remark3: null,
    SOUDF_Note: null,
    SOUDF_ToPONo: blankToNull(row.po_no),
    InvAddr1: blankToNull(row.addr1),
    InvAddr2: blankToNull(row.addr2),
    InvAddr3: addr3,
    InvAddr4: blankToNull(row.addr4),
    Attention: null,
    SOUDF_VENUE: null,
    Status: "PENDING",
    Ready: false,
    Region: sheetRegion(salesLocation, addr3),
    LastModified: row.last_modified_text,
  };
}

const LEG_KEY_WORD: Record<AssrLegKind, "INSPECTION" | "PICKUP" | "SERVICE"> = {
  INSPECT: "INSPECTION",
  PICKUP: "PICKUP",
  DELIVERY: "SERVICE",
};

export function toAssrLegRecords(row: AssrFeedRow): AssrLegRecord[] {
  const base = legBase(row);
  const keyDoc = blankToNull(row.doc_no) ?? row.assr_no;
  const ref = blankToNull(row.ref_no);
  const legKey = (kind: AssrLegKind): string => `${keyDoc}-${LEG_KEY_WORD[kind]}`;
  const legRef = (kind: AssrLegKind): string => (ref ? `${ref}-${LEG_KEY_WORD[kind]}` : LEG_KEY_WORD[kind]);
  const legs: AssrLegRecord[] = [];
  if (row.inspection_by === "own" && blankToNull(row.inspection_visit_at)) {
    legs.push({ ...base, Kind: "INSPECT", DocNo: legKey("INSPECT"), TransferTo: row.assr_no, Ref: legRef("INSPECT"), SOUDF_BRANDING: LEG_KEY_WORD.INSPECT, Remark2: "SERVICE INSPECTION", SalesExemptionExpiryDate: row.inspection_visit_at });
  }
  if (row.pickup_by === "customer" && blankToNull(row.customer_pickup_at)) {
    legs.push({ ...base, Kind: "PICKUP", DocNo: legKey("PICKUP"), TransferTo: row.assr_no, Ref: legRef("PICKUP"), SOUDF_BRANDING: LEG_KEY_WORD.PICKUP, Remark2: "SERVICE PICKUP", SalesExemptionExpiryDate: row.customer_pickup_at });
  }
  if (row.delivery_by === "own" && blankToNull(row.do_date)) {
    legs.push({ ...base, Kind: "DELIVERY", DocNo: legKey("DELIVERY"), TransferTo: row.assr_no, Ref: legRef("DELIVERY"), SOUDF_BRANDING: LEG_KEY_WORD.DELIVERY, Remark2: "SERVICE DELIVERY", SalesExemptionExpiryDate: row.do_date });
  }
  return legs;
}
