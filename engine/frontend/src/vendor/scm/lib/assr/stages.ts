import { ASSR_STAGE_LABEL } from "../assr-stage-labels";
import { ASSR_SUB_STATUSES, assrSubStatusLabelOf, type AssrSubStatusDef } from "../assr-sub-statuses";

export type AssrStageKey =
  | "pending_review"
  | "under_verification"
  | "pending_solution"
  | "pending_supplier_pickup"
  | "pending_item_ready"
  | "pending_delivery_service"
  | "completed"
  | "voided";

export interface AssrStageDef {
  key: AssrStageKey;
  short: string;
  long: string;
  owner: string;
  desc: string;
}

export const ASSR_STAGES: AssrStageDef[] = [
  { key: "pending_review",           short: "Review",      long: ASSR_STAGE_LABEL.pending_review,           owner: "Service Admin", desc: "New case — first review" },
  { key: "pending_solution",         short: "Solution",    long: ASSR_STAGE_LABEL.pending_solution,         owner: "Service Admin", desc: "Decide fix & assign supplier" },
  { key: "under_verification",       short: "Verify",      long: ASSR_STAGE_LABEL.under_verification,       owner: "Service Admin", desc: "Inspect & verify the issue" },
  { key: "pending_supplier_pickup",  short: "Pickup",      long: ASSR_STAGE_LABEL.pending_supplier_pickup,  owner: "Service Admin", desc: "Customer pickup · supplier pickup · supplier return" },
  { key: "pending_item_ready",       short: "Pending Item Ready", long: ASSR_STAGE_LABEL.pending_item_ready, owner: "Service Admin", desc: "Repair done — QC check" },
  { key: "pending_delivery_service", short: "Delivery",    long: ASSR_STAGE_LABEL.pending_delivery_service, owner: "Logistic Admin", desc: "Schedule return delivery" },
  { key: "completed",                short: "Completed",   long: ASSR_STAGE_LABEL.completed,                owner: "System", desc: "Closed & rated" },
];

export const ASSR_STAGE_INDEX: Record<string, number> = Object.fromEntries(
  ASSR_STAGES.map((s, i) => [s.key, i]),
);

export const ASSR_SUPPLIER_ONLY_STAGES: readonly string[] = [];

export function resolutionRoute(
  m: string | null | undefined,
): "supplier" | "internal" | null {
  if (!m) return null;
  if (m === "field_service_own" || m === "return_visit") return "internal";
  return "supplier";
}

export function isStageActive(
  method: string | null | undefined,
  stageKey: string,
  currentStage: string,
): boolean {
  if (stageKey === currentStage) return true;
  if (resolutionRoute(method) !== "internal") return true;
  return !ASSR_SUPPLIER_ONLY_STAGES.includes(stageKey);
}

export function filterActiveStages<T>(
  stages: readonly T[],
  method: string | null | undefined,
  currentStage: string,
  keyOf: (s: T) => string,
): T[] {
  return stages.filter((s) => isStageActive(method, keyOf(s), currentStage));
}

export { ASSR_SUB_STATUSES, type AssrSubStatusDef };

export function assrSubStatus(
  stage: string | null | undefined,
  stored: string | null | undefined,
): AssrSubStatusDef | null {
  const opts = ASSR_SUB_STATUSES[stage || ""];
  if (!opts) return null;
  return opts.find((o) => o.key === stored) ?? opts[0];
}

const normalizeStageLabel = (s: string): string =>
  s
    .replace(/^\s*pending\s+/i, "")
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .toLowerCase();

export function assrSubStatusAddsInfo(
  stageLabel: string,
  subStatusLabel: string,
): boolean {
  return normalizeStageLabel(subStatusLabel) !== normalizeStageLabel(stageLabel);
}

export function assrSubStatusLabel(key: string | null | undefined): string {
  return assrSubStatusLabelOf(key) ?? (key || "—");
}

export function activeAssrStages(
  method: string | null | undefined,
  currentStage: string,
): AssrStageDef[] {
  return filterActiveStages(ASSR_STAGES, method, currentStage, (s) => s.key);
}
