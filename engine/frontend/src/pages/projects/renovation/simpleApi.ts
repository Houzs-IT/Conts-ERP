/* Wire types and calls for the simplified renovation project (owner decisions
   11 Oct 2026). Shapes mirror engine/backend/src/routes/renovationProject.ts and
   the additions to GET /api/renovation/:id. */

import { api } from "../../../api/client";
import type { ProjectDetail, SupplyCondition, TaskView } from "./renovationApi";
import type { FlowStepKey, HoldFlag, PersonRole } from "../../../vendor/shared/renovation-stages";
import type { ProjectDocuments } from "./projectDocsModel";
import type { StatusLine } from "./procurementStatusModel";

export type { FlowStepKey, HoldFlag, PersonRole };

export interface FlowView {
  current: FlowStepKey;
  currentLabel: string;
  currentIndex: number;
  derived: FlowStepKey;
  manualStep: FlowStepKey | null;
  manualInEffect: boolean;
  steps: Array<{ key: FlowStepKey; label: string }>;
}

/** One Design step (engine services/renovation/stageRules.ts): a work In Design in Project Maintenance, or "variants". */
export interface DesignStepStatus {
  code: string;
  label: string;
  done: boolean;
  /** The day it was done or is booked for (YYYY-MM-DD); null when there is none. */
  date: string | null;
  /** Short state text: "Done", "Measured", "Booked", "Not booked", "Approved", "Waiting approval", "Amendment open", ... */
  state: string;
}

/** One catalog category on the Renovation stage: every category is listed; onProject says the SO has lines in it. */
export interface RenovationCategoryStatus {
  code: string;
  label: string;
  onProject: boolean;
  /** Every line of the category delivered; always false when not on the project. */
  done: boolean;
  linesDone: number;
  linesTotal: number;
}

/** One stage with its status (owner rules 19 Nov 2026, engine services/renovation/flow.ts). */
export interface FlowStageStatus {
  key: FlowStepKey;
  label: string;
  /** The stage's own rule is met. */
  complete: boolean;
  /** Complete, yet the project waits here: Sales order linked, no payment recorded on it yet. */
  waiting: boolean;
  state: string;
  /** Design only. */
  designSteps?: DesignStepStatus[];
  /** Renovation only. */
  categories?: RenovationCategoryStatus[];
}

/** The stages' second layer (GET /api/renovation/:id `stageLayers`; engine flow.ts stageLayersOf): every active stage's
    status in order, every catalog category in catalog order (sort_order) for Renovation, and the Design steps. */
export interface StageLayers {
  stages: Array<{ key: FlowStepKey; label: string; complete: boolean; waiting: boolean; state: string }>;
  renovation: { categories: RenovationCategoryStatus[] };
  design?: { steps: DesignStepStatus[] };
}

/** The flow as the project detail sends it: the six stages with their status, in order. Optional for an older engine. */
export interface ProjectFlow extends FlowView {
  stages?: FlowStageStatus[];
}

export interface Hold { flag: HoldFlag; note: string | null; at: string | null }
export interface Money { contractSen: number | null; receivedSen: number | null; receivedPct: number | null }
export interface KeyHolder { personId: number | null; name: string | null; movedOn: string }
export interface PersonRef { id: number | null; name: string | null }
export interface Assignee { id: number; name: string }
export interface AttendingPerson { id: number; name: string; active: boolean; phone: string | null; roles?: PersonRole[] }

export type RenovationTaskView = TaskView & { category_code?: string | null; occurrence?: number; assignees?: Assignee[]; actual_start: string | null };

/** The current step against its SLA (owner, 16 Oct 2026; engine services/renovation/stepSla.ts). */
export interface StepSlaStep { key: FlowStepKey; label: string; days: number | null; source: "default" | "project" | "maintenance"; defaultDays: number | null }
export interface StepSlaView {
  stepKey: FlowStepKey; enteredOn: string | null; daysIn: number | null; days: number | null; overdueBy: number | null;
  steps: StepSlaStep[]; totalDays: number | null;
}

export type FinanceKind = "RENOVATION" | "INHOUSE_RENOVATION";

export interface RenovationProjectDetail extends Omit<ProjectDetail, "tasks"> {
  flow: ProjectFlow;
  /** The stages' second layer (owner rules 19 Nov 2026). */
  stageLayers: StageLayers;
  /** null before migration 0121 (or from an older engine) */
  stepSla?: StepSlaView | null;
  hold: Hold | null;
  money: Money;
  /** Live POs for the project's SO lines; older servers leave it out. */
  poCount?: number;
  keyHolder: KeyHolder | null;
  vo: { count: number; approved: number } | null;
  people: { sales: PersonRef; designer: PersonRef; renoPic: PersonRef; pic: PersonRef; attending: AttendingPerson[] };
  tasks: RenovationTaskView[];
}

export interface RenovationBoardRow {
  id: number;
  code: string | null;
  name: string;
  building: string | null;
  unitNo: string | null;
  customerName: string | null;
  soDocNo: string | null;
  soDate: string | null;
  sales: { personId: number | null; name: string | null };
  /** the Project PIC (projects.reno_pic_person_id) */
  renoPic: { personId: number | null; name: string | null };
  contractSen: number | null;
  receivedSen: number | null;
  receivedPct: number | null;
  moneyHidden: boolean;
  step: { key: FlowStepKey; label: string; index: number; count: number; manual: boolean };
  hold: { flag: HoldFlag; label: string; note: string | null } | null;
  statusText: string;
  furnitureArrival: SupplyCondition | null;
  renoItemArrival: SupplyCondition | null;
  keyHolder: KeyHolder | null;
  vo: { has: boolean; count: number; approved: number } | null;
  handoverDate: string | null;
  plannedHandoverDate: string | null;
  /** Older servers leave it out. */
  renovationCategories?: Array<{ code: string; done: boolean }>;
  /** The day the project was created, and the day it reached Closed (null until then); filled by the system
      (migration 0117). Optional: an engine older than 15 Oct 2026 does not send them. */
  startDate?: string | null;
  endDate?: string | null;
  /** The current step against its SLA (owner, 16 Oct 2026); null in Closed or before migration 0121. */
  sla?: { days: number | null; daysIn: number | null; overdueBy: number | null; enteredOn?: string | null } | null;
  redFlagCount: number;
  /** Optional: an engine older than 15 Oct 2026 sends only the count. */
  redFlags?: Array<{ code: string; text: string }>;
  archived: boolean;
}

export interface Person {
  id: number;
  name: string;
  roles: PersonRole[];
  active: boolean;
  user_id: number | null;
  phone: string | null;
  notes: string | null;
  source: string;
  /** From the person's user account (migration 0113); null on people not linked to an account. */
  position?: string | null;
  department?: string | null;
  /** Offered in the pickers: linked to an active user account. Before migration 0113, every active person. */
  offered?: boolean;
  /** Follows a user account (name and on/off come from Users and roles). */
  linked?: boolean;
  /** Site crew without a login (owner, 14 Oct 2026): pickable as site task crew only, kept in Project Maintenance. */
  crew?: boolean;
  /** Holds Project PIC on the Permissions chart (Management always does). */
  pic?: boolean;
}

export interface FlowStepRow { step_key: FlowStepKey; label: string; sort_order: number; active: boolean; sla_days?: number | null }
/** One site task a person is crew on (GET /crew-assignments). */
export interface CrewAssignment {
  person_id: number; task_id: number; label: string; state: string; planned_start: string | null; planned_end: string | null;
  project_id: number; project_code: string | null; project_name: string;
}
export interface TaskCategoryRow { code: string; label: string; stage_key: string; trade_code: string | null; internal_key: string | null; sort_order: number; active: boolean; notion: boolean }

export interface StepInfo extends FlowView {
  projectId: number;
  manual: { step: FlowStepKey; reason: string | null; at: string | null; inEffect: boolean } | null;
  hold: Hold | null;
  history: Array<{ id: number; kind: string; from_value: string | null; to_value: string | null; reason: string | null; user_name: string | null; at: string }>;
}

export interface KeyMove {
  id: number; project_id: number; moved_on: string; from_person_id: number | null; from_person_name: string | null; to_person_id: number | null;
  to_person_name: string | null; note: string | null; recorded_by_name: string | null;
}
export interface NamedRef { id: number; name: string }
export interface OnsiteFile { id: number; file_name: string; r2_key: string; content_type: string | null }
export interface SiteMeasure { id: number; done_on: string | null; person_name: string | null; note: string | null; people?: NamedRef[]; files?: OnsiteFile[] }
export interface DesignFile {
  id: number; kind: "2d" | "3d" | "other"; version: number; file_name: string; r2_key: string | null; external_url: string | null;
  person_name: string | null; uploaded_by_name: string | null; uploaded_at: string; note: string | null;
  submitted_on: string | null; next_person_id: number | null; next_person_name: string | null; people?: NamedRef[]; person_id?: number | null;
  content_type?: string | null; size_bytes?: number | null;
}
export interface DesignNote {
  id: number; kind: "3d" | "2d"; noted_on: string; requested_by_person_id: number | null; requested_by_person_name: string | null;
  requested_by_text: string | null; note: string; created_by_name: string | null; closed_by_file_id: number | null; closed_at: string | null;
}
export type ProcMode = "follow" | "own" | "none";
export interface ProcDates { poDate: string | null; deliveryDate: string | null }
export interface ProcSub { code: string; label: string; mode: ProcMode; stored: ProcDates; effective: ProcDates; updatedAt: string | null; updatedBy: string | null }
export interface ProcGroup extends ProcDates { code: string; label: string; updatedAt: string | null; updatedBy: string | null; subs: ProcSub[] }
export interface LinkableSo { doc_no: string; so_date: string | null; debtor_name: string | null; status: string; local_total_sen: number | null; building: string | null; unit_no: string | null }

const R = "/api/renovation";

/** A work of the list in Project Maintenance (backend services/renovation/workTypes.ts). */
export interface WorkTypeRow {
  id: number; code: string; label: string; rule: "booking" | "measure" | "approve_3d" | "approve_2d" | "payment_2";
  bookable: boolean; inDesign: boolean; sortOrder: number; active: boolean; system: boolean;
}

export const simpleApi = {
  boardRows: (archived = false) => api.get<{ data: RenovationBoardRow[]; categories?: Array<{ code: string; label: string }> }>(`${R}/board-rows${archived ? "?archived=1" : ""}`),
  detail: (id: number) => api.get<RenovationProjectDetail>(`${R}/${id}`),
  people: (q: { role?: PersonRole; active?: boolean } = {}) => {
    const p = new URLSearchParams();
    if (q.role) p.set("role", q.role);
    if (q.active !== undefined) p.set("active", q.active ? "1" : "0");
    const qs = p.toString();
    return api.get<{ data: Person[]; fromUsers?: boolean; picListed?: boolean }>(`${R}/people${qs ? `?${qs}` : ""}`);
  },
  createPerson: (b: { name: string; roles: PersonRole[]; phone?: string | null; notes?: string | null }) => api.post<{ id: number }>(`${R}/people`, b),
  patchPerson: (id: number, b: Partial<{ name: string; roles: PersonRole[]; active: boolean; phone: string | null; notes: string | null }>) =>
    api.patch<{ ok: true }>(`${R}/people/${id}`, b),
  flowSteps: () => api.get<{ data: FlowStepRow[]; slaReady?: boolean }>(`${R}/flow-steps`),
  /** The default days a project may stay in a step; null = no SLA. */
  setFlowStepSla: (key: FlowStepKey, days: number | null) => api.put<{ ok: true; days: number | null }>(`${R}/flow-steps/${key}/sla`, { days }),
  /** A project's own days for one of its steps; useDefault puts it back on the default. */
  setStepSla: (id: number, key: FlowStepKey, b: { days: number | null } | { useDefault: true }) => api.put<{ ok: true; days: number | null }>(`${R}/${id}/step-sla/${key}`, b),
  setPlannedHandover: (id: number, date: string | null) => api.patch<{ ok: true }>(`${R}/${id}`, { plannedHandoverDate: date }),
  /** Renovation or inhouse renovation (Conts, finance phase 1.5); null follows the quotation's brand. */
  setFinanceKind: (id: number, kind: FinanceKind | null) => api.patch<{ ok: true }>(`${R}/${id}`, { financeKind: kind }),
  /** The project's brand; its open sales order and the contract letterhead follow. */
  setBrand: (id: number, brandId: number) => api.patch<{ ok: true }>(`${R}/${id}`, { brandId }),
  /** Only while nothing is made on the project; otherwise the answer says what is there (chew, 10 Nov 2026). */
  /** The works start date; the answer says how many sales order lines it dated from the package template SLA. */
  startProject: (id: number, date: string) => api.post<{ ok: true; startedOn: string; dated: number }>(`${R}/${id}/start`, { date }),
  workTypes: () => api.get<{ data: WorkTypeRow[] }>(`${R}/work-types`),
  createWorkType: (b: { label: string; bookable: boolean; inDesign: boolean }) => api.post<{ ok: true; id: number | null; code: string }>(`${R}/work-types`, b),
  patchWorkType: (code: string, b: Partial<Pick<WorkTypeRow, "label" | "bookable" | "inDesign" | "sortOrder" | "active">>) => api.patch<{ ok: true }>(`${R}/work-types/${encodeURIComponent(code)}`, b),
  deleteWorkType: (code: string) => api.del<{ ok: true; archived: boolean; entries?: number }>(`${R}/work-types/${encodeURIComponent(code)}`),
  deleteProject: (id: number) => api.del<{ ok: true; code: string | null; name: string }>(`${R}/${id}`),
  crewAssignments: () => api.get<{ data: CrewAssignment[] }>(`${R}/crew-assignments`),
  patchFlowStep: (key: FlowStepKey, b: Partial<{ label: string; sortOrder: number; active: boolean }>) => api.patch<{ ok: true }>(`${R}/flow-steps/${key}`, b),
  taskCategories: () => api.get<{ data: TaskCategoryRow[] }>(`${R}/task-categories`),
  patchTaskCategory: (code: string, b: Partial<{ label: string; sortOrder: number; active: boolean }>) => api.patch<{ ok: true }>(`${R}/task-categories/${code}`, b),
  step: (id: number) => api.get<StepInfo>(`${R}/${id}/step`),
  setStep: (id: number, step: FlowStepKey, reason: string | null) => api.post<{ ok: true }>(`${R}/${id}/step`, { step, reason }),
  followData: (id: number) => api.post<{ ok: true }>(`${R}/${id}/step/follow-data`, {}),
  /** Handover completed by hand, or Close pressed; reopen undoes it. Closed counts only once the contract is fully settled. */
  flowStage: (id: number, key: "handover" | "closed", action: "complete" | "reopen") =>
    api.post<{ ok: true; unchanged?: true; flow?: ProjectFlow | null }>(`${R}/${id}/flow-stage/${key}/${action}`, {}),
  setHold: (id: number, flag: HoldFlag, note: string | null) => api.post<{ ok: true }>(`${R}/${id}/hold`, { flag, note }),
  clearHold: (id: number) => api.post<{ ok: true }>(`${R}/${id}/hold/clear`, {}),
  setPeople: (id: number, b: Partial<{ salesPersonId: number | null; designerPersonId: number | null; renoPicPersonId: number | null; picPersonId: number | null; attendingPersonIds: number[] }>) =>
    api.patch<{ ok: true }>(`${R}/${id}/people`, b),
  keyLog: (projectId: number) => api.get<{ data: KeyMove[] }>(`${R}/key-log?projectId=${projectId}`),
  addKeyMove: (id: number, b: { movedOn: string; fromPersonId: number | null; toPersonId: number | null; note?: string | null }) =>
    api.post<{ id: number }>(`${R}/${id}/key-moves`, b),
  editKeyMove: (moveId: number, b: { movedOn: string; fromPersonId: number | null; toPersonId: number | null; note?: string | null }) =>
    api.patch<{ ok: true }>(`${R}/key-moves/${moveId}`, b),
  deleteKeyMove: (moveId: number) => api.del<{ ok: true }>(`${R}/key-moves/${moveId}`),
  designRecords: (projectId: number) => api.get<{ measures: SiteMeasure[]; files: DesignFile[]; notes: DesignNote[] }>(`${R}/design-records?projectId=${projectId}`),
  addSiteMeasure: (id: number, b: { doneOn: string; personIds: number[]; note?: string | null }) => api.post<{ id: number }>(`${R}/${id}/site-measures`, b),
  uploadOnsiteFile: (id: number, recordId: number, file: File) =>
    api.postBinary<{ id: number }>(`${R}/${id}/site-measures/${recordId}/files?fileName=${encodeURIComponent(file.name)}`, file, file.type || "application/octet-stream"),
  uploadDesignFile: (id: number, kind: "2d" | "3d" | "other", file: File, personIds: number[], note: string | null, extra: { submittedOn?: string; nextPersonId?: number | null } = {}) => {
    const p = new URLSearchParams({ kind, fileName: file.name });
    if (personIds.length) p.set("personIds", personIds.join(","));
    if (extra.submittedOn) p.set("submittedOn", extra.submittedOn);
    if (extra.nextPersonId) p.set("nextPersonId", String(extra.nextPersonId));
    if (note) p.set("note", note);
    return api.postBinary<{ id: number; version: number }>(`${R}/${id}/design-files?${p.toString()}`, file, file.type || "application/octet-stream");
  },
  addDesignLink: (id: number, b: { kind: "2d" | "3d"; url: string; name?: string | null; submittedOn: string; personIds: number[]; nextPersonId?: number | null; note?: string | null }) =>
    api.post<{ id: number; version: number }>(`${R}/${id}/design-links`, b),
  editDesignFile: (fileId: number, b: Partial<{ personIds: number[]; nextPersonId: number | null; submittedOn: string; url: string; note: string | null }>) =>
    api.patch<{ ok: true }>(`${R}/design-files/${fileId}`, b),
  editSiteMeasure: (recordId: number, b: { doneOn: string; personIds: number[]; note: string | null }) => api.patch<{ ok: true }>(`${R}/site-measures/${recordId}`, b),
  addDesignNote: (id: number, b: { kind: "2d" | "3d"; notedOn: string; requestedByPersonId: number | null; requestedByText: string | null; note: string }) =>
    api.post<{ id: number }>(`${R}/${id}/design-notes`, b),
  procurement: (id: number) => api.get<{ projectId: number; groups: ProcGroup[] }>(`${R}/${id}/procurement`),
  /** Every transaction document of the project (mig 0116); ready: false before it is applied. */
  documents: (id: number) => api.get<ProjectDocuments>(`${R}/${id}/documents`),
  /** Every item line of the project: ordered, received, delivered, with its GRs and DOs (Procurement details). */
  /** soCount: the project's sales orders (not cancelled); absent from an engine older than 16 Oct 2026. */
  procurementStatus: (id: number) => api.get<{ ready: boolean; projectId: number; soCount?: number; lines: StatusLine[] }>(`${R}/${id}/procurement-status`),
  setCategoryDates: (id: number, group: string, b: ProcDates) =>
    api.put<{ ok: true; groups: ProcGroup[] }>(`${R}/${id}/procurement/${encodeURIComponent(group)}`, b),
  setSubDates: (id: number, group: string, sub: string, b: { mode: ProcMode } & Partial<ProcDates>) =>
    api.put<{ ok: true; groups: ProcGroup[] }>(`${R}/${id}/procurement/${encodeURIComponent(group)}/${encodeURIComponent(sub)}`, b),
  fileUrl: (id: number, key: string) => `${R}/${id}/files?key=${encodeURIComponent(key)}`,
  linkableSos: (q: string) => api.get<{ data: LinkableSo[] }>(`${R}/linkable-sos?q=${encodeURIComponent(q)}`),
  linkSo: (projectId: number, docNo: string) => api.post<{ ok: true }>(`${R}/link-so`, { projectId, docNo }),
  unlinkSo: (projectId: number) => api.post<{ ok: true }>(`${R}/${projectId}/unlink-so`, {}),
  projectFromSo: (b: { docNo: string; projectTypeId: number; name?: string | null }) => api.post<{ id: number; code: string }>(`${R}/from-so`, b),
  addTask: (id: number, b: { categoryCode: string; fulfilment: "po" | "internal"; assigneeIds: number[]; plannedStart?: string | null; plannedEnd?: string | null }) =>
    api.post<{ id: number }>(`${R}/${id}/tasks`, b),
  setAssignees: (taskId: number, personIds: number[]) => api.put<{ ok: true }>(`${R}/trade-tasks/${taskId}/assignees`, { personIds }),
  setFulfilment: (taskId: number, kind: "inhouse" | "po") => api.post<{ ok: true }>(`${R}/trade-tasks/${taskId}/fulfilment`, { kind }),
};
