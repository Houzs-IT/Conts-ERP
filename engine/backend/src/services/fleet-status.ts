export type VehicleStatus =
  | "AVAILABLE"
  | "SERVICE_DUE"
  | "PLANNED_MAINTENANCE"
  | "WAITING_PARTS"
  | "BREAKDOWN"
  | "COMPLIANCE_BLOCKED"
  | "OUT_OF_SERVICE";

export type ComplianceDocType =
  | "PUSPAKOM"
  | "ROAD_TAX"
  | "INSURANCE"
  | "APAD"
  | "CROSS_BORDER";

export const COMPLIANCE_DOC_TYPES: readonly ComplianceDocType[] = [
  "PUSPAKOM",
  "ROAD_TAX",
  "INSURANCE",
  "APAD",
  "CROSS_BORDER",
] as const;

export const COMPLIANCE_DOC_LABELS: Record<ComplianceDocType, string> = {
  PUSPAKOM: "PUSPAKOM inspection",
  ROAD_TAX: "Road Tax / LKM",
  INSURANCE: "Insurance",
  APAD: "APAD permit",
  CROSS_BORDER: "Cross-border permit",
};

export type PuspakomResult = "PASS" | "FAIL";

export type ReminderLevel =
  | "EXPIRED"
  | "ESCALATE"
  | "RED"
  | "NOTIFY"
  | "AMBER"
  | "PREPARE"
  | "OK";

export const REMINDER_THRESHOLDS = {
  ESCALATE: 7,
  RED: 14,
  NOTIFY: 30,
  AMBER: 45,
  PREPARE: 60,
} as const;

export const SERVICE_DUE_KM_THRESHOLD = 1000;
export const SERVICE_DUE_DAYS_THRESHOLD = 14;

const MS_PER_DAY = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function daysUntil(date: string | null | undefined, today: string): number | null {
  if (!date || !ISO_DATE.test(date.slice(0, 10))) return null;
  if (!ISO_DATE.test(today.slice(0, 10))) return null;
  const a = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / MS_PER_DAY);
}

export function reminderLevel(daysRemaining: number | null): ReminderLevel {
  if (daysRemaining === null) return "OK";
  if (daysRemaining < 0) return "EXPIRED";
  if (daysRemaining <= REMINDER_THRESHOLDS.ESCALATE) return "ESCALATE";
  if (daysRemaining <= REMINDER_THRESHOLDS.RED) return "RED";
  if (daysRemaining <= REMINDER_THRESHOLDS.NOTIFY) return "NOTIFY";
  if (daysRemaining <= REMINDER_THRESHOLDS.AMBER) return "AMBER";
  if (daysRemaining <= REMINDER_THRESHOLDS.PREPARE) return "PREPARE";
  return "OK";
}

export function isActionableReminder(level: ReminderLevel): boolean {
  return level !== "OK";
}

export function reminderTone(level: ReminderLevel): "crit" | "warn" | "ok" {
  if (level === "EXPIRED" || level === "ESCALATE" || level === "RED") return "crit";
  if (level === "NOTIFY" || level === "AMBER" || level === "PREPARE") return "warn";
  return "ok";
}

export interface ComplianceDocInput {
  docType: ComplianceDocType;
  expiryDate: string | null;
  result?: PuspakomResult | null;
}

export function isComplianceBlocking(doc: ComplianceDocInput, today: string): boolean {
  if (doc.docType === "PUSPAKOM" && doc.result === "FAIL") return true;
  const d = daysUntil(doc.expiryDate, today);
  return d !== null && d < 0;
}

export function currentDocsByType<T extends { docType: ComplianceDocType; expiryDate: string | null; issueDate?: string | null }>(
  docs: readonly T[],
): Map<ComplianceDocType, T> {
  const current = new Map<ComplianceDocType, T>();
  for (const doc of docs) {
    const held = current.get(doc.docType);
    if (!held) {
      current.set(doc.docType, doc);
      continue;
    }
    if (rank(doc) > rank(held)) current.set(doc.docType, doc);
  }
  return current;
}

function rank(doc: { expiryDate: string | null; issueDate?: string | null }): number {
  const e = doc.expiryDate && ISO_DATE.test(doc.expiryDate.slice(0, 10)) ? Date.parse(`${doc.expiryDate.slice(0, 10)}T00:00:00Z`) : -Infinity;
  const i = doc.issueDate && ISO_DATE.test(doc.issueDate.slice(0, 10)) ? Date.parse(`${doc.issueDate.slice(0, 10)}T00:00:00Z`) : -Infinity;
  return Math.max(e, i);
}

export interface StatusInput {
  today: string;
  outOfService?: boolean;
  currentDocs?: readonly ComplianceDocInput[];
  currentMileageKm?: number | null;
  nextServiceKm?: number | null;
  nextServiceDate?: string | null;
  plans?: readonly MaintenancePlanInput[];
  openWorkOrder?: "PLANNED" | "WAITING_PARTS" | null;
  breakdownActive?: boolean;
}

export function isServiceDue(input: StatusInput): boolean {
  const { currentMileageKm, nextServiceKm, nextServiceDate, today } = input;
  if (
    typeof currentMileageKm === "number" &&
    typeof nextServiceKm === "number" &&
    currentMileageKm >= nextServiceKm - SERVICE_DUE_KM_THRESHOLD
  ) {
    return true;
  }
  const d = daysUntil(nextServiceDate ?? null, today);
  if (d !== null && d <= SERVICE_DUE_DAYS_THRESHOLD) return true;
  if (anyPlanDue(input.plans, currentMileageKm ?? null, today)) return true;
  return false;
}

export function isComplianceBlocked(input: StatusInput): boolean {
  return (input.currentDocs ?? []).some((doc) => isComplianceBlocking(doc, input.today));
}

export function deriveVehicleStatus(input: StatusInput): VehicleStatus {
  if (input.outOfService) return "OUT_OF_SERVICE";
  if (isComplianceBlocked(input)) return "COMPLIANCE_BLOCKED";
  if (input.breakdownActive) return "BREAKDOWN";
  if (input.openWorkOrder === "WAITING_PARTS") return "WAITING_PARTS";
  if (input.openWorkOrder === "PLANNED") return "PLANNED_MAINTENANCE";
  if (isServiceDue(input)) return "SERVICE_DUE";
  return "AVAILABLE";
}

export function canDispatch(status: VehicleStatus): boolean {
  return status === "AVAILABLE" || status === "SERVICE_DUE";
}

export const VEHICLE_STATUS_LABELS: Record<VehicleStatus, string> = {
  AVAILABLE: "Available",
  SERVICE_DUE: "Service Due Soon",
  PLANNED_MAINTENANCE: "Planned Maintenance",
  WAITING_PARTS: "Waiting Parts",
  BREAKDOWN: "Breakdown",
  COMPLIANCE_BLOCKED: "Compliance Blocked",
  OUT_OF_SERVICE: "Out of Service",
};

export type PlanComponent =
  | "ENGINE_OIL"
  | "OIL_FILTER"
  | "GEARBOX_OIL"
  | "BRAKE_INSPECTION"
  | "BRAKE_PADS"
  | "TYRES"
  | "BATTERY"
  | "ALIGNMENT"
  | "AIRCON"
  | "SUSPENSION"
  | "COOLING_SYSTEM"
  | "PUSPAKOM_PREP";

export const PLAN_COMPONENTS: readonly PlanComponent[] = [
  "ENGINE_OIL",
  "OIL_FILTER",
  "GEARBOX_OIL",
  "BRAKE_INSPECTION",
  "BRAKE_PADS",
  "TYRES",
  "BATTERY",
  "ALIGNMENT",
  "AIRCON",
  "SUSPENSION",
  "COOLING_SYSTEM",
  "PUSPAKOM_PREP",
] as const;

export const PLAN_COMPONENT_LABELS: Record<PlanComponent, string> = {
  ENGINE_OIL: "Engine oil",
  OIL_FILTER: "Oil + filter",
  GEARBOX_OIL: "Gearbox oil",
  BRAKE_INSPECTION: "Brake inspection",
  BRAKE_PADS: "Brake pads",
  TYRES: "Tyres",
  BATTERY: "Battery",
  ALIGNMENT: "Wheel alignment",
  AIRCON: "Air-conditioning",
  SUSPENSION: "Suspension",
  COOLING_SYSTEM: "Cooling system",
  PUSPAKOM_PREP: "PUSPAKOM prep",
};

export type MileageSource = "DAY_COMPLETE" | "MANUAL" | "SERVICE";
export const MILEAGE_SOURCES: readonly MileageSource[] = ["DAY_COMPLETE", "MANUAL", "SERVICE"] as const;

export const ABNORMAL_JUMP_KM_PER_DAY = 1500;

export interface MaintenancePlanInput {
  component: string;
  intervalKm?: number | null;
  intervalMonths?: number | null;
  lastDoneDate?: string | null;
  lastDoneKm?: number | null;
  active?: boolean | null;
}

export function addMonths(date: string | null | undefined, months: number | null | undefined): string | null {
  if (!date || !ISO_DATE.test(date.slice(0, 10))) return null;
  if (typeof months !== "number" || !Number.isFinite(months) || months <= 0) return null;
  const [y, m, d] = date.slice(0, 10).split("-").map((n) => Number(n));
  const zeroBased = m - 1 + Math.trunc(months);
  const targetY = y + Math.floor(zeroBased / 12);
  const targetM = zeroBased % 12;
  const lastDay = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${String(targetY).padStart(4, "0")}-${String(targetM + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function planNextDueKm(plan: MaintenancePlanInput): number | null {
  if (typeof plan.intervalKm !== "number" || plan.intervalKm <= 0) return null;
  if (typeof plan.lastDoneKm !== "number" || plan.lastDoneKm < 0) return null;
  return plan.lastDoneKm + plan.intervalKm;
}

export function planNextDueDate(plan: MaintenancePlanInput): string | null {
  return addMonths(plan.lastDoneDate ?? null, plan.intervalMonths ?? null);
}

export interface PlanDue {
  component: string;
  nextDueKm: number | null;
  nextDueDate: string | null;
  kmRemaining: number | null;
  daysRemaining: number | null;
  dueSoon: boolean;
  overdue: boolean;
  tone: "crit" | "warn" | "ok";
}

export function derivePlanDue(
  plan: MaintenancePlanInput,
  currentKm: number | null | undefined,
  today: string,
): PlanDue {
  const nextDueKm = planNextDueKm(plan);
  const nextDueDate = planNextDueDate(plan);
  const kmRemaining =
    nextDueKm !== null && typeof currentKm === "number" ? nextDueKm - currentKm : null;
  const daysRemaining = daysUntil(nextDueDate, today);

  const overdueKm = kmRemaining !== null && kmRemaining < 0;
  const overdueDate = daysRemaining !== null && daysRemaining < 0;
  const dueSoonKm = kmRemaining !== null && kmRemaining <= SERVICE_DUE_KM_THRESHOLD;
  const dueSoonDate = daysRemaining !== null && daysRemaining <= SERVICE_DUE_DAYS_THRESHOLD;

  const overdue = overdueKm || overdueDate;
  const dueSoon = dueSoonKm || dueSoonDate;
  return {
    component: plan.component,
    nextDueKm,
    nextDueDate,
    kmRemaining,
    daysRemaining,
    dueSoon,
    overdue,
    tone: overdue ? "crit" : dueSoon ? "warn" : "ok",
  };
}

export function anyPlanDue(
  plans: readonly MaintenancePlanInput[] | undefined,
  currentKm: number | null | undefined,
  today: string,
): boolean {
  return (plans ?? []).some((p) => (p.active ?? true) && derivePlanDue(p, currentKm ?? null, today).dueSoon);
}

export type MileageVerdict = "OK" | "ROLLBACK" | "ABNORMAL_JUMP";

export interface MileageGuardInput {
  previousKm: number | null;
  previousDate?: string | null;
  newKm: number;
  newDate: string;
  abnormalJumpKmPerDay?: number;
}

export interface MileageAssessment {
  verdict: MileageVerdict;
  accepted: boolean;
  flagged: boolean;
  deltaKm: number | null;
  days: number | null;
}

export function assessMileageReading(input: MileageGuardInput): MileageAssessment {
  const { previousKm, newKm } = input;
  if (previousKm === null || previousKm === undefined) {
    return { verdict: "OK", accepted: true, flagged: false, deltaKm: null, days: null };
  }
  const deltaKm = newKm - previousKm;
  const gap = daysUntil(input.newDate, input.previousDate ?? "");
  const days = gap === null ? 1 : Math.max(1, gap);
  if (deltaKm < 0) {
    return { verdict: "ROLLBACK", accepted: false, flagged: true, deltaKm, days };
  }
  const perDay = input.abnormalJumpKmPerDay ?? ABNORMAL_JUMP_KM_PER_DAY;
  if (deltaKm > perDay * days) {
    return { verdict: "ABNORMAL_JUMP", accepted: true, flagged: true, deltaKm, days };
  }
  return { verdict: "OK", accepted: true, flagged: false, deltaKm, days };
}

export type BreakdownSeverity = "MINOR" | "MAJOR" | "CRITICAL";
export const BREAKDOWN_SEVERITIES: readonly BreakdownSeverity[] = ["MINOR", "MAJOR", "CRITICAL"] as const;

export type BreakdownStatus = "OPEN" | "TOWING" | "IN_WORKSHOP" | "RESOLVED";
export const BREAKDOWN_STATUSES: readonly BreakdownStatus[] = ["OPEN", "TOWING", "IN_WORKSHOP", "RESOLVED"] as const;

export const BREAKDOWN_STATUS_LABELS: Record<BreakdownStatus, string> = {
  OPEN: "Open",
  TOWING: "Towing",
  IN_WORKSHOP: "In workshop",
  RESOLVED: "Resolved",
};

export interface BreakdownCaseInput {
  severity: string;
  status: string;
}

export function isCaseGrounding(c: BreakdownCaseInput): boolean {
  return c.severity === "CRITICAL" && c.status !== "RESOLVED";
}

export function isBreakdownActive(cases: readonly BreakdownCaseInput[] | undefined): boolean {
  return (cases ?? []).some(isCaseGrounding);
}

export function breakdownDowntimeHours(
  c: { breakdownStart?: string | null; occurredAt?: string | null; recoveryTime?: string | null },
  nowIso: string,
): number | null {
  const start = c.breakdownStart ?? c.occurredAt ?? null;
  if (!start) return null;
  const s = Date.parse(start);
  if (Number.isNaN(s)) return null;
  const end = c.recoveryTime ? Date.parse(c.recoveryTime) : Date.parse(nowIso);
  if (Number.isNaN(end)) return null;
  return Math.max(0, (end - s) / 3_600_000);
}

export type WorkOrderState =
  | "REPORTED"
  | "DIAGNOSED"
  | "QUOTED"
  | "APPROVED"
  | "IN_REPAIR"
  | "WAITING_PARTS"
  | "COMPLETED"
  | "VERIFIED";

export const WORK_ORDER_STATES: readonly WorkOrderState[] = [
  "REPORTED",
  "DIAGNOSED",
  "QUOTED",
  "APPROVED",
  "IN_REPAIR",
  "WAITING_PARTS",
  "COMPLETED",
  "VERIFIED",
] as const;

export const WORK_ORDER_STATE_LABELS: Record<WorkOrderState, string> = {
  REPORTED: "Reported",
  DIAGNOSED: "Diagnosed",
  QUOTED: "Quoted",
  APPROVED: "Approved",
  IN_REPAIR: "In Repair",
  WAITING_PARTS: "Waiting Parts",
  COMPLETED: "Completed",
  VERIFIED: "Verified",
};

export const WORK_ORDER_TRANSITIONS: Record<WorkOrderState, readonly WorkOrderState[]> = {
  REPORTED: ["DIAGNOSED"],
  DIAGNOSED: ["QUOTED", "APPROVED"],
  QUOTED: ["APPROVED"],
  APPROVED: ["IN_REPAIR"],
  IN_REPAIR: ["WAITING_PARTS", "COMPLETED"],
  WAITING_PARTS: ["IN_REPAIR", "COMPLETED"],
  COMPLETED: ["VERIFIED"],
  VERIFIED: [],
};

export function canTransitionWorkOrder(from: WorkOrderState, to: WorkOrderState): boolean {
  return (WORK_ORDER_TRANSITIONS[from] ?? []).includes(to);
}

export function isWorkOrderOpen(state: WorkOrderState): boolean {
  return state !== "COMPLETED" && state !== "VERIFIED";
}

export function workOrderSeam(
  workOrders: readonly { status: string }[] | undefined,
): "PLANNED" | "WAITING_PARTS" | null {
  let planned = false;
  for (const wo of workOrders ?? []) {
    const s = wo.status as WorkOrderState;
    if (!isWorkOrderOpen(s)) continue;
    if (s === "WAITING_PARTS") return "WAITING_PARTS";
    if (s === "IN_REPAIR") planned = true;
  }
  return planned ? "PLANNED" : null;
}

export interface WorkOrderTotalInput {
  labourSen?: number | null;
  outsideServiceSen?: number | null;
  towingSen?: number | null;
  taxSen?: number | null;
  parts?: readonly WorkOrderLineInput[];
}

export interface WorkOrderLineInput {
  qty?: number | null;
  unitPriceSen?: number | null;
  /** Per-line discount PERCENT. Workshop invoices discount per line, not per
   *  document — WJO00403 carries 15% on 14 of its 19 lines and none on the
   *  other 5. Absent / invalid means no discount, never a silent 100%. */
  discountPct?: number | null;
  /** The amount PRINTED on the document. When present it WINS: the vendor's
   *  own rounding is theirs, and a stored record that quietly disagrees with
   *  the paper is worse than one that repeats it. Null means not printed. */
  amountSen?: number | null;
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

/** What one line costs: the printed amount if there is one, else
 *  `qty x unit price x (1 - discount%)`.
 *
 *  Verified against T FORCE quotation WJO00403 line by line — e.g. 4 x RM1,100
 *  at 15% prints RM3,740.00, and the 19 lines sum to its RM22,208.50 total. */
export function workOrderLineSen(line: WorkOrderLineInput): number {
  if (line.amountSen != null && Number.isFinite(line.amountSen)) {
    return Math.max(0, Math.round(line.amountSen));
  }
  const gross = num(line.qty) * num(line.unitPriceSen);
  const pct = Math.min(100, Math.max(0, num(line.discountPct)));
  return Math.max(0, Math.round(gross * (1 - pct / 100)));
}

/** The derived work-order total: lines + labour + outside service + towing + tax.
 *  Never stored (see the migration header) — it cannot drift from the legs.
 *
 *  `labourSen` is the HEADER scalar, which pre-dates LABOUR-section lines
 *  (mig 0241). The two must never both be filled for one record — the route is
 *  the single writer that enforces it — so summing both here is correct and
 *  costs nothing while the scalar defaults to 0. */
export function workOrderTotalSen(wo: WorkOrderTotalInput): number {
  const partsSen = (wo.parts ?? []).reduce((sum, p) => sum + workOrderLineSen(p), 0);
  return (
    Math.round(wo.labourSen ?? 0) +
    partsSen +
    Math.round(wo.outsideServiceSen ?? 0) +
    Math.round(wo.towingSen ?? 0) +
    Math.round(wo.taxSen ?? 0)
  );
}

export type ComponentType =
  | "TYRE"
  | "BATTERY"
  | "BRAKE_PADS"
  | "ALTERNATOR"
  | "STARTER"
  | "GEARBOX"
  | "AIR_COMPRESSOR"
  | "OTHER";

export const COMPONENT_TYPES: readonly ComponentType[] = [
  "TYRE",
  "BATTERY",
  "BRAKE_PADS",
  "ALTERNATOR",
  "STARTER",
  "GEARBOX",
  "AIR_COMPRESSOR",
  "OTHER",
] as const;

export const COMPONENT_TYPE_LABELS: Record<ComponentType, string> = {
  TYRE: "Tyre",
  BATTERY: "Battery",
  BRAKE_PADS: "Brake pads",
  ALTERNATOR: "Alternator",
  STARTER: "Starter",
  GEARBOX: "Gearbox",
  AIR_COMPRESSOR: "Air compressor",
  OTHER: "Other",
};

export type ComponentPosition = "FRONT_L" | "FRONT_R" | "REAR_L" | "REAR_R" | "NA";
export const COMPONENT_POSITIONS: readonly ComponentPosition[] = ["FRONT_L", "FRONT_R", "REAR_L", "REAR_R", "NA"] as const;
export const COMPONENT_POSITION_LABELS: Record<ComponentPosition, string> = {
  FRONT_L: "Front left",
  FRONT_R: "Front right",
  REAR_L: "Rear left",
  REAR_R: "Rear right",
  NA: "N/A",
};

export type ComponentStatus = "ACTIVE" | "REMOVED";

export type ComponentEventType = "ROTATION" | "PUNCTURE" | "REPAIR" | "INSPECTION" | "OTHER";
export const COMPONENT_EVENT_TYPES: readonly ComponentEventType[] = ["ROTATION", "PUNCTURE", "REPAIR", "INSPECTION", "OTHER"] as const;

export interface ComponentLifeInput {
  status: string;
  fittedKm?: number | null;
  removedKm?: number | null;
  purchasePriceSen?: number | null;
  warrantyUntil?: string | null;
}

export interface ComponentLife {
  kmUsed: number | null;
  costPerKmSen: number | null;
  underWarranty: boolean | null;
}

export function deriveComponentLife(
  comp: ComponentLifeInput,
  currentKm: number | null | undefined,
  today: string,
): ComponentLife {
  const fitted = typeof comp.fittedKm === "number" && comp.fittedKm >= 0 ? comp.fittedKm : null;
  const endKm =
    comp.status === "REMOVED"
      ? (typeof comp.removedKm === "number" && comp.removedKm >= 0 ? comp.removedKm : null)
      : (typeof currentKm === "number" && currentKm >= 0 ? currentKm : null);
  let kmUsed: number | null = null;
  if (fitted !== null && endKm !== null && endKm >= fitted) kmUsed = endKm - fitted;

  let costPerKmSen: number | null = null;
  if (kmUsed !== null && kmUsed > 0 && typeof comp.purchasePriceSen === "number" && comp.purchasePriceSen >= 0) {
    costPerKmSen = Math.round(comp.purchasePriceSen / kmUsed);
  }

  let underWarranty: boolean | null = null;
  const d = daysUntil(comp.warrantyUntil ?? null, today);
  if (d !== null) underWarranty = d >= 0;

  return { kmUsed, costPerKmSen, underWarranty };
}
