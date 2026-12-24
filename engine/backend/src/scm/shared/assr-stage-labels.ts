export type AssrStageColor = "grey" | "blue" | "amber" | "violet" | "green";

export const ASSR_STAGE_LABEL: Record<string, string> = {
  pending_review: "Pending Review",
  pending_solution: "Pending Solution",
  under_verification: "Under Verification",
  pending_supplier_pickup: "Pickup / Return",
  pending_item_ready: "Pending Item Ready",
  pending_delivery_service: "Pending Delivery / Service",
  completed: "Completed",
  voided: "Voided — Not Valid",
  pending_inspection: "Under Verification",
  pending_item_pickup: "Pickup / Return",
  registration: "Pending Review",
  triage: "Under Verification",
  action: "Pending Solution",
  logistics: "Pending Item Pickup",
  resolution: "Pending Delivery / Service",
  closed: "Completed",
};

export const ASSR_CUSTOMER_STAGE_LABEL: Record<string, string | undefined> = {
  pending_supplier_pickup: "Pending Supplier Pickup",
  pending_item_pickup: "Pending Supplier Pickup",
};

export const ASSR_STAGE_COLOR: Record<string, AssrStageColor | undefined> = {
  pending_review: "grey",
  pending_solution: "amber",
  under_verification: "blue",
  pending_supplier_pickup: "violet",
  pending_item_ready: "violet",
  pending_delivery_service: "violet",
  completed: "green",
  voided: "grey",
  pending_inspection: "blue",
  pending_item_pickup: "violet",
  registration: "grey",
  triage: "blue",
  action: "amber",
  logistics: "violet",
  resolution: "violet",
  closed: "green",
};

export function assrStageLabel(stage: string | null | undefined): string {
  const key = stage ?? "";
  return ASSR_STAGE_LABEL[key] ?? key;
}

export function assrCustomerStatus(stage: string | null | undefined): {
  label: string;
  color: AssrStageColor;
} {
  const key = stage ?? "";
  const override = ASSR_CUSTOMER_STAGE_LABEL[key];
  return {
    label: override ?? (key ? assrStageLabel(key) : "Unknown"),
    color: ASSR_STAGE_COLOR[key] ?? "grey",
  };
}

export const ASSR_SHEET_STATUS: Record<string, string> = {
  pending_review: "Pending Review",
  under_verification: "Under Verification",
  pending_solution: "Pending Solution",
  pending_supplier_pickup: "Pending Supplier Pickup",
  pending_item_ready: "Pending Item Ready",
  pending_delivery_service: "Pending Delivery/Service",
  completed: "Completed",
  voided: "Voided",
};
