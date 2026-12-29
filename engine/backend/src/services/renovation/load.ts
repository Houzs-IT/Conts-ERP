/* Reads everything the renovation board and project detail need, set-based:
   about a dozen queries for any number of projects, through env.DB (Hyperdrive),
   so the free Workers plan's 50 outside calls per request is never in reach.

   Phase 2's (sales documents) tables are read as they are; if an environment's
   migrations lag behind the code they may be missing:
     - scm.reno_doc_lines / reno_doc_sections missing (42P01) -> lines = null:
       nothing is auto-skipped and the board conditions read "not available".
     - billing tables missing -> billing not available: no prompts, and the
       hardware gate stays CLOSED. Amounts always come from phase 2's billingViews.
   Phase 2's column names are read through to_jsonb(row)->>'col', so a column
   that is named differently reads as null instead of failing the whole page.
   Any other read error is thrown: the route answers 409 and no gate opens. */

import { categoryGroupOf, isCatalogGroup, type CatalogGroup } from "../../scm/shared/renovation-catalog";
import { needsPurchaseOrder } from "../../scm/lib/renovation-po-split";
import type { BillingFacts, InstalmentFact } from "./billing";
import { normTrigger } from "./billing";
import type { LineSupply } from "./conditions";
import type { LinePod } from "./pod";
import type { ContractLine, StoredStage } from "./stages";
import { billingViews, type BillingView } from "../../scm/lib/renovation-billing";
import { renoDbFromD1 } from "./dbBridge";
import type { FlowStepRow } from "./flow";
import type { StepSlaView } from "./stepSla";
import { loadStageInputs } from "./stageLoad";
import { amendmentStatus, renoVoStatus, voTally, type VoBucket } from "./voWords";
import type { StageInputs } from "./stageRules";
import { measureStep, type StepTimer } from "../../scm/lib/step-timer";

export interface DbStmt {
  bind(...args: unknown[]): DbStmt;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}
export interface Db {
  prepare(sql: string): DbStmt;
  batch?(stmts: DbStmt[]): Promise<unknown[]>;
}

export function isMissingRelation(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  return err?.code === "42P01" || /relation .* does not exist/i.test(String(err?.message ?? ""));
}

const ids = (xs: ReadonlyArray<string | number>) => JSON.stringify(xs.map(String));

async function rows<T>(db: Db, sql: string, ...args: unknown[]): Promise<T[]> {
  const res = await db.prepare(sql).bind(...args).all<T>();
  return (res.results ?? []) as T[];
}

export interface ProjectRow {
  id: number;
  code: string | null;
  name: string;
  company_id: number;
  project_kind: string;
  project_type_id: number | null;
  customer_kind: string | null;
  finance_kind: string | null;
  brand: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  pos_owner_id: string | null;
  pos_unit_id: string | null;
  building: string | null;
  unit_no: string | null;
  site_address: string | null;
  reno_stage: string | null;
  signed_at: string | null;
  planned_handover_date: string | null;
  handed_over_at: string | null;
  closed_at: string | null;
  salesperson_name: string | null;
  pic_id: number | null;
  notes: string | null;
  created_at: string | null;
  archived_at: string | null;
  /* simplified project (migration 0083); optional so older fixtures still type */
  sales_person_id?: number | null;
  sales_person_name?: string | null;
  designer_person_id?: number | null;
  designer_person_name?: string | null;
  reno_pic_person_id?: number | null;
  reno_pic_person_name?: string | null;
  flow_manual_step?: string | null;
  flow_manual_base_step?: string | null;
  flow_manual_reason?: string | null;
  flow_manual_by?: number | null;
  flow_manual_at?: string | null;
  hold_flag?: string | null;
  hold_note?: string | null;
  hold_at?: string | null;
  source?: string | null;
  source_ref?: string | null;
  /* filled by the app, never typed (migration 0117, projectDates.ts) */
  start_date?: string | null;
  end_date?: string | null;
  /* The works start, set by Start project (migration 0340): SLA lines are dated from it. */
  works_started_on?: string | null;
}

export const PROJECT_COLS =
  "p.id, p.code, p.name, p.company_id, p.project_kind, p.project_type_id, p.customer_kind, p.finance_kind, p.brand, p.customer_id::text AS customer_id, " +
  "p.customer_name, p.customer_phone, p.customer_email, p.pos_owner_id, p.pos_unit_id, p.building, p.unit_no, p.site_address, p.layout_label, " +
  "p.reno_stage, p.signed_at, p.planned_handover_date::text AS planned_handover_date, p.handed_over_at, p.closed_at, " +
  "p.salesperson_name, p.pic_id, p.notes, p.created_at, p.archived_at, " +
  "p.sales_person_id::int AS sales_person_id, sp.name AS sales_person_name, p.designer_person_id::int AS designer_person_id, " +
  "dp.name AS designer_person_name, p.reno_pic_person_id::int AS reno_pic_person_id, rp.name AS reno_pic_person_name, " +
  "p.flow_manual_step, p.flow_manual_base_step, p.flow_manual_reason, p.flow_manual_by::int AS flow_manual_by, p.flow_manual_at, " +
  "p.hold_flag, p.hold_note, p.hold_at, p.source, p.source_ref, p.start_date, p.end_date, p.works_started_on::text AS works_started_on";

export const PROJECT_PEOPLE_JOINS =
  "LEFT JOIN project_people sp ON sp.id = p.sales_person_id " +
  "LEFT JOIN project_people dp ON dp.id = p.designer_person_id " +
  "LEFT JOIN project_people rp ON rp.id = p.reno_pic_person_id";

export interface TypeRow { id: number; slug: string; name: string; stage_keys: string[]; checklist_template_id: number | null }

export interface ChecklistRow {
  id: number;
  project_id: number;
  section_id: number | null;
  stage_key: string | null;
  seq: number;
  title: string;
  status: string;
  item_key: string | null;
  evidence_hint: string | null;
  skippable: boolean;
  skip_reason: string | null;
  skipped_by: number | null;
  skipped_at: string | null;
  completed_at: string | null;
  completed_by: number | null;
  evidence_r2_key: string | null;
  notes: string | null;
}

export interface SoRow {
  doc_no: string;
  project_id: number;
  status: string;
  so_date: string | null;
  agent: string | null;
  local_total_sen: number | null;
  so_kind: string | null;
}

export interface RawLine extends ContractLine {
  omitted: boolean;
  soDocNo: string;
  supplierId: string | null;
}

export interface PoLineRow {
  id: string;
  so_item_id: string;
  purchase_order_id: string;
  po_number: string;
  supplier_id: string;
  supplier_name: string | null;
  qty: number;
  received_qty: number;
  po_status: string;
}

export interface TaskRow {
  id: number;
  project_id: number;
  stage_key: string;
  trade_code: string;
  fix_phase: string;
  label: string;
  seq: number;
  fulfilment_kind: string;
  supplier_id: string | null;
  supplier_name: string | null;
  purchase_order_id: string | null;
  po_number: string | null;
  state: string;
  skip_reason: string | null;
  skip_source: string | null;
  skipped_at: string | null;
  planned_start: string | null;
  planned_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  done_at: string | null;
  completed_by_grn_id: string | null;
  notes: string | null;
  /* migration 0084; optional so older fixtures still type */
  category_code?: string | null;
  occurrence?: number;
  source?: string | null;
  source_ref?: string | null;
  assignees?: Array<{ id: number; name: string }>;
}

export interface KeyHolder { personId: number | null; name: string | null; movedOn: string }
export interface VoSummary { count: number; approved: number }

export interface TaskLineRow { task_id: number; so_item_id: string; purchase_order_item_id: string | null }
export interface HandoverRow { project_id: number; customer_signer_name: string; signed_at: string; keys_returned: number | null; access_cards_returned: number | null; deposit_refund_note: string | null }
export interface DefectRow { id: number; project_id: number; phase: string; stage_key: string | null; location: string | null; item_description: string | null; reason: string | null; photo_r2_key: string | null; due_date: string | null; closed_at: string | null; reported_at: string | null }

export interface ProjectFacts {
  project: ProjectRow;
  type: TypeRow | null;
  stored: StoredStage[];
  checklist: ChecklistRow[];
  so: SoRow | null;
  /** The first confirmed sales order linked to the project, of any kind (owner, 24 Oct 2026: a confirmed SO is the
      signed contract, whether it came from a renovation quotation or the sales order form). */
  signedSo?: SoRow | null;
  /** live lines (not omitted); null when there is no renovation SO or lines cannot be read */
  lines: ContractLine[] | null;
  /** every ITEM/CHILD line including VO-omitted ones (trade tasks need omissions) */
  allLines: RawLine[] | null;
  linesUnavailable: "no_so" | "table_missing" | null;
  poLines: PoLineRow[];
  supply: Map<string, LineSupply>;
  pods: Map<string, LinePod>;
  billing: BillingFacts;
  tasks: TaskRow[];
  taskLines: TaskLineRow[];
  handover: HandoverRow | null;
  defects: DefectRow[];
  /* simplified project; optional so older fixtures still type */
  flowSteps?: FlowStepRow[];
  keyHolder?: KeyHolder | null;
  vo?: VoSummary | null;
  /** the current step against its SLA (stepSla.ts); filled by syncStepSla, absent before migration 0121 */
  stepSla?: StepSlaView | null;
  /** what the stage rules read (stageLoad.ts, owner 19 Nov 2026); absent on fixtures, which then fall back to the SO facts above */
  stage?: StageInputs | null;
}

export interface LoadOptions {
  /** Only the checklist rows the board needs (by item_key) instead of all. */
  checklistKeys?: readonly string[];
  /** false skips the stage reads (stageLoad.ts); the stages then fall back to the facts loaded here. */
  stage?: boolean;
  stepTimer?: StepTimer;
}

const BOARD_CHECKLIST_KEYS = ["keys_collected", "keys_returned", "renovation_permit", "shop_drawings_signed", "handover_signed"];

export async function loadProjectRows(db: Db, companySql: string, opts: { projectId?: number; includeArchived?: boolean } = {}): Promise<ProjectRow[]> {
  const where = [`p.project_kind = 'renovation'`];
  const args: unknown[] = [];
  if (opts.projectId != null) { where.push("p.id = ?"); args.push(opts.projectId); }
  if (!opts.includeArchived) where.push("p.archived_at IS NULL");
  const list = await rows<ProjectRow>(db, `SELECT ${PROJECT_COLS} FROM projects p ${PROJECT_PEOPLE_JOINS} WHERE ${where.join(" AND ")}${companySql} ORDER BY p.id DESC`, ...args);
  /* bigint columns arrive as strings from postgres.js; every map below keys on numbers. */
  const num = (x: unknown) => (x == null ? null : Number(x));
  return list.map((p) => ({ ...p, id: Number(p.id), company_id: Number(p.company_id), project_type_id: num(p.project_type_id), pic_id: num(p.pic_id) }));
}

/** Rows by key, each group in the order the rows came; a row without a key is left out. */
function groupBy<T, K>(xs: readonly T[], keyOf: (x: T) => K | undefined): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const x of xs) {
    const key = keyOf(x);
    if (key === undefined) continue;
    const group = out.get(key);
    if (group) group.push(x);
    else out.set(key, [x]);
  }
  return out;
}

const IN_BIGINTS = "(SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)";
const jsonList = (sql: string, order = ""): string => `(SELECT coalesce(json_agg(x${order ? ` ORDER BY ${order}` : ""}), '[]'::json) FROM (${sql}) x)`;

function jsonRows<T>(v: unknown): T[] {
  let x = v;
  if (typeof x === "string") {
    try { x = JSON.parse(x); } catch { return []; }
  }
  return Array.isArray(x) ? (x as T[]) : [];
}

interface Lookups {
  types: TypeRow[];
  sos: SoRow[];
  taskLines: TaskLineRow[];
  flowSteps: Array<FlowStepRow & { company_id: number }>;
  keyHolders: Array<{ project_id: number; person_id: number | null; name: string | null; moved_on: string }>;
  assignees: Array<{ task_id: number; id: number; name: string }>;
}

/** Project types, sales orders, task lines, flow steps, key holders and task assignees, in one statement. Every column
    is text, a number or a boolean, so the JSON round trip gives the same values the separate reads gave. */
async function loadLookups(db: Db, pids: readonly number[], typeIds: readonly number[], companyIds: readonly number[]): Promise<Lookups> {
  const r = await db.prepare(
    `SELECT ${jsonList(`SELECT id::int AS id, slug, name, to_json(stage_keys) AS stage_keys, checklist_template_id::int AS checklist_template_id
                          FROM project_types WHERE id IN ${IN_BIGINTS}`)} AS types,
            ${jsonList(`SELECT so.doc_no, so.project_id::int AS project_id, so.status::text AS status, so.so_date::text AS so_date, so.agent, so.local_total_sen,
                               to_jsonb(so)->>'so_kind' AS so_kind
                          FROM scm.mfg_sales_orders so
                         WHERE so.project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::int)
                           AND so.status::text <> 'CANCELLED'`)} AS sos,
            ${jsonList(`SELECT l.task_id::int AS task_id, l.so_item_id::text AS so_item_id, l.purchase_order_item_id::text AS purchase_order_item_id
                          FROM project_trade_task_lines l JOIN project_trade_tasks t ON t.id = l.task_id
                         WHERE t.project_id IN ${IN_BIGINTS}`)} AS task_lines,
            ${jsonList(`SELECT s.company_id::int AS company_id, s.step_key, s.label, s.sort_order, s.active, (to_jsonb(s)->>'sla_days')::int AS sla_days
                          FROM project_flow_steps s WHERE s.company_id IN ${IN_BIGINTS}`)} AS flow_steps,
            ${jsonList(`SELECT DISTINCT ON (km.project_id) km.project_id::int AS project_id, km.to_person_id::int AS person_id, pp.name, km.moved_on::text AS moved_on
                          FROM project_key_moves km LEFT JOIN project_people pp ON pp.id = km.to_person_id
                         WHERE km.project_id IN ${IN_BIGINTS}
                         ORDER BY km.project_id, km.moved_on DESC, km.id DESC`)} AS key_holders,
            ${jsonList(`SELECT a.task_id::int AS task_id, pp.id::int AS id, pp.name
                          FROM project_trade_task_assignees a JOIN project_people pp ON pp.id = a.person_id JOIN project_trade_tasks t ON t.id = a.task_id
                         WHERE t.project_id IN ${IN_BIGINTS}`, "x.task_id, x.name")} AS assignees`,
  ).bind(ids(typeIds), ids(pids), ids(pids), ids(companyIds), ids(pids), ids(pids)).first<Record<string, unknown>>();
  return {
    types: jsonRows<TypeRow>(r?.types),
    sos: jsonRows<SoRow>(r?.sos),
    taskLines: jsonRows<TaskLineRow>(r?.task_lines),
    flowSteps: jsonRows<FlowStepRow & { company_id: number }>(r?.flow_steps),
    keyHolders: jsonRows<Lookups["keyHolders"][number]>(r?.key_holders),
    assignees: jsonRows<Lookups["assignees"][number]>(r?.assignees),
  };
}

export async function loadRenovationFacts(db: Db, projects: readonly ProjectRow[], opts: LoadOptions = {}): Promise<Map<number, ProjectFacts>> {
  const out = new Map<number, ProjectFacts>();
  if (projects.length === 0) return out;
  const pids = projects.map((p) => p.id);
  const typeIds = [...new Set(projects.map((p) => p.project_type_id).filter((x): x is number => x != null))];
  const keys = opts.checklistKeys ?? null;

  const companyIds = [...new Set(projects.map((p) => Number(p.company_id)))];
  /* The reads whose columns are all text, numbers and booleans come back in one statement as JSON (same values, one
     round trip instead of six); the ones with timestamps keep their own statement so they still arrive as dates. */
  const [lookups, stages, checklist, tasks, handovers, defects] = await Promise.all([
    measureStep(opts.stepTimer, "lookups", loadLookups(db, pids, typeIds, companyIds)),
    rows<StoredStage & { project_id: number }>(db,
      `SELECT project_id::int AS project_id, stage_key, state, skip_reason, skipped_by::int AS skipped_by, skipped_at, started_at, started_by::int AS started_by, done_at, done_by::int AS done_by,
              planned_start::text AS planned_start, planned_end::text AS planned_end
         FROM project_stages WHERE project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)`, ids(pids)),
    rows<ChecklistRow>(db,
      `SELECT ck.id::int AS id, ck.project_id::int AS project_id, ck.section_id::int AS section_id, s.stage_key, ck.seq::int AS seq, ck.title, ck.status, ck.item_key, ck.evidence_hint,
              ck.skippable, ck.skip_reason, ck.skipped_by::int AS skipped_by, ck.skipped_at, ck.completed_at, ck.completed_by::int AS completed_by, ck.evidence_r2_key, ck.notes
         FROM project_checklist ck
         LEFT JOIN project_checklist_sections s ON s.id = ck.section_id
        WHERE ck.project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)
          ${keys ? "AND ck.item_key IN (SELECT jsonb_array_elements_text(?::text::jsonb))" : ""}
        ORDER BY ck.project_id, s.sort_order NULLS LAST, ck.seq`,
      ...(keys ? [ids(pids), JSON.stringify(keys)] : [ids(pids)])),
    rows<TaskRow>(db,
      `SELECT t.id::int AS id, t.project_id::int AS project_id, t.stage_key, t.trade_code, t.fix_phase, t.label, t.seq, t.fulfilment_kind,
              t.supplier_id::text AS supplier_id, sup.name AS supplier_name, t.purchase_order_id::text AS purchase_order_id, po.po_number,
              t.state, t.skip_reason, t.skip_source, t.skipped_at, t.planned_start::text AS planned_start, t.planned_end::text AS planned_end,
              t.actual_start::text AS actual_start, t.actual_end::text AS actual_end, t.done_at, t.completed_by_grn_id::text AS completed_by_grn_id, t.notes,
              t.category_code, t.occurrence::int AS occurrence, t.source, t.source_ref
         FROM project_trade_tasks t
         LEFT JOIN scm.suppliers sup ON sup.id = t.supplier_id
         LEFT JOIN scm.purchase_orders po ON po.id = t.purchase_order_id
        WHERE t.project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)
        ORDER BY t.project_id, t.seq, t.id`, ids(pids)),
    rows<HandoverRow>(db,
      `SELECT project_id::int AS project_id, customer_signer_name, signed_at, keys_returned, access_cards_returned, deposit_refund_note
         FROM project_handovers WHERE project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)`, ids(pids)),
    rows<DefectRow>(db,
      `SELECT id::int AS id, project_id::int AS project_id, phase, stage_key, location, item_description, reason, photo_r2_key, due_date::text AS due_date, closed_at, reported_at
         FROM project_defects
        WHERE project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint) AND archived_at IS NULL
        ORDER BY id`, ids(pids)),
  ]);
  opts.stepTimer?.lap("facts-first");
  const { types, sos, taskLines, flowSteps, keyHolders, assignees } = lookups;
  const assigneesByTask = new Map<number, Array<{ id: number; name: string }>>();
  for (const a of assignees) {
    const list = assigneesByTask.get(Number(a.task_id)) ?? [];
    list.push({ id: Number(a.id), name: a.name });
    assigneesByTask.set(Number(a.task_id), list);
  }
  for (const t of tasks) t.assignees = assigneesByTask.get(Number(t.id)) ?? [];

  /* A project may hold more than one renovation SO (owner, 26 Nov 2026): the earliest is the main contract that
     drives the instalment prompts, every one adds its lines and its money. An SO without so_kind = RENOVATION is a
     furniture order and never drives stages. */
  const sosByProject = groupBy(sos, (so) => (so.so_kind === "RENOVATION" ? Number(so.project_id) : undefined));
  for (const list of sosByProject.values()) list.sort((a, b) => String(a.so_date ?? "9999").localeCompare(String(b.so_date ?? "9999")) || a.doc_no.localeCompare(b.doc_no));
  const docNos = [...sosByProject.values()].flat().map((s) => s.doc_no);

  /* The renovation contracts' billing is read once and shared with the stage reads (stageLoad.ts reads the same
     contracts' payments), instead of once each. */
  const renoSos = [...sosByProject.values()].flat();
  const views: Promise<Map<string, BillingView> | null> = renoSos.length ? billingViewsOrMissing(db, renoSos.map((s) => s.doc_no)) : Promise.resolve(new Map());
  const [lineRes, poLines, doRows, siteRows, billingByDoc, voRows, stageBy] = await Promise.all([
    measureStep(opts.stepTimer, "contract", loadContractLines(db, docNos)),
    docNos.length
      ? rows<PoLineRow>(db,
          `SELECT poi.id::text AS id, poi.so_item_id::text AS so_item_id, poi.purchase_order_id::text AS purchase_order_id, po.po_number,
                  po.supplier_id::text AS supplier_id, sup.name AS supplier_name, poi.qty, poi.received_qty, po.status::text AS po_status
             FROM scm.purchase_order_items poi
             JOIN scm.purchase_orders po ON po.id = poi.purchase_order_id
             LEFT JOIN scm.suppliers sup ON sup.id = po.supplier_id
             JOIN scm.mfg_sales_order_items i ON i.id = poi.so_item_id
            WHERE i.doc_no IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND po.status::text <> 'CANCELLED'`, ids(docNos))
      : Promise.resolve([] as PoLineRow[]),
    docNos.length
      ? rows<{ so_item_id: string; qty: number; pod: boolean }>(db,
          `SELECT doi.so_item_id::text AS so_item_id, SUM(doi.qty)::int AS qty,
                  bool_or(d.pod_r2_key IS NOT NULL OR d.signature_data IS NOT NULL) AS pod
             FROM scm.delivery_order_items doi JOIN scm.delivery_orders d ON d.id = doi.delivery_order_id
            WHERE d.so_doc_no IN (SELECT jsonb_array_elements_text(?::text::jsonb))
              AND d.status::text IN ('SIGNED', 'DELIVERED', 'INVOICED') AND doi.so_item_id IS NOT NULL
            GROUP BY doi.so_item_id`, ids(docNos))
      : Promise.resolve([] as Array<{ so_item_id: string; qty: number; pod: boolean }>),
    rows<{ so_item_id: string; qty: number }>(db,
      `SELECT poi.so_item_id::text AS so_item_id, SUM(gi.qty_accepted)::int AS qty
         FROM scm.grn_items gi
         JOIN scm.grns g ON g.id = gi.grn_id
         JOIN scm.purchase_order_items poi ON poi.id = gi.purchase_order_item_id
        WHERE g.project_id IN (SELECT (jsonb_array_elements_text(?::text::jsonb))::bigint)
          AND g.received_at_site AND g.status::text NOT IN ('CANCELLED', 'DRAFT') AND poi.so_item_id IS NOT NULL
        GROUP BY poi.so_item_id`, ids(pids)),
    measureStep(opts.stepTimer, "billing", loadBilling(db, renoSos, views)),
    /* Every sales order of the project, as the VO tab reads them (betaVoPo.ts PROJECT_SO), not only the contracts. */
    loadVoCounts(db, sos.map((s) => s.doc_no)),
    opts.stage === false ? Promise.resolve(new Map<number, StageInputs>()) : loadStageInputs(db, projects, { billing: views, stepTimer: opts.stepTimer }),
  ]);
  opts.stepTimer?.lap("facts-second");

  const supply = new Map<string, LineSupply>();
  for (const pl of poLines) {
    const s = supply.get(pl.so_item_id) ?? { orderedQty: 0, receivedQty: 0, deliveredQty: 0 };
    s.orderedQty += Number(pl.qty ?? 0);
    s.receivedQty += Number(pl.received_qty ?? 0);
    supply.set(pl.so_item_id, s);
  }
  const pods = new Map<string, LinePod>();
  for (const d of doRows) {
    const s = supply.get(d.so_item_id) ?? { orderedQty: 0, receivedQty: 0, deliveredQty: 0 };
    s.deliveredQty += Number(d.qty ?? 0);
    supply.set(d.so_item_id, s);
    const p = pods.get(d.so_item_id) ?? { siteQty: 0, doPodQty: 0 };
    if (d.pod) p.doPodQty += Number(d.qty ?? 0);
    pods.set(d.so_item_id, p);
  }
  for (const r of siteRows) {
    const p = pods.get(r.so_item_id) ?? { siteQty: 0, doPodQty: 0 };
    p.siteQty += Number(r.qty ?? 0);
    pods.set(r.so_item_id, p);
  }

  /* Each long list is sorted into projects once. Searching it again for every project grew with projects x tasks x task
     lines, until the board rows took longer than a request may and the Projects list had no stages (21 Dec 2026). */
  const typeById = new Map(types.map((t) => [Number(t.id), t]));
  const stagesBy = groupBy(stages, (s) => Number(s.project_id));
  const checklistBy = groupBy(checklist, (c) => Number(c.project_id));
  const tasksBy = groupBy(tasks, (t) => Number(t.project_id));
  const projectOfTask = new Map(tasks.map((t) => [Number(t.id), Number(t.project_id)]));
  const taskLinesBy = groupBy(taskLines, (tl) => projectOfTask.get(Number(tl.task_id)));
  const projectOfDoc = new Map([...sosByProject].flatMap(([id, list]) => list.map((s) => [s.doc_no, id] as const)));
  const linesBy = lineRes.lines ? groupBy(lineRes.lines, (l) => projectOfDoc.get(l.soDocNo)) : null;
  const allSosBy = groupBy(sos, (s) => Number(s.project_id));
  for (const project of projects) {
    const projectSos = sosByProject.get(project.id) ?? [];
    const so: SoRow | null = projectSos.length > 0 ? projectSos[0] : null;
    const signedSo = sos
      .filter((s) => Number(s.project_id) === project.id && String(s.status).toUpperCase() !== "DRAFT")
      .sort((a, b) => String(a.so_date ?? "9999").localeCompare(String(b.so_date ?? "9999")) || a.doc_no.localeCompare(b.doc_no))[0] ?? null;
    const all = so && linesBy ? linesBy.get(project.id) ?? [] : null;
    const soItemIds = new Set(all?.map((l) => l.soItemId) ?? []);
    out.set(project.id, {
      project,
      type: project.project_type_id != null ? (typeById.get(Number(project.project_type_id)) ?? null) : null,
      stored: stagesBy.get(project.id) ?? [],
      checklist: checklistBy.get(project.id) ?? [],
      so,
      signedSo,
      allLines: all,
      lines: all ? all.filter((l) => !l.omitted) : null,
      linesUnavailable: !so ? "no_so" : lineRes.lines ? null : "table_missing",
      poLines: poLines.filter((pl) => soItemIds.has(pl.so_item_id)),
      supply,
      pods,
      billing: so ? combinedBilling(projectSos.map((s) => billingByDoc.get(s.doc_no) ?? { available: false, unavailableReason: "table_missing", contractSen: null, instalments: [] }))
        : { available: false, unavailableReason: "no_so", contractSen: null, instalments: [] },
      tasks: tasksBy.get(project.id) ?? [],
      taskLines: taskLinesBy.get(project.id) ?? [],
      handover: handovers.find((h) => Number(h.project_id) === project.id) ?? null,
      defects: defects.filter((d) => Number(d.project_id) === project.id),
      flowSteps: flowSteps.filter((s) => Number(s.company_id) === Number(project.company_id))
        .map((s) => ({ step_key: s.step_key, label: s.label, sort_order: Number(s.sort_order), active: s.active === true || String(s.active) === "true",
          sla_days: s.sla_days == null ? null : Number(s.sla_days) })),
      keyHolder: (() => {
        const k = keyHolders.find((r) => Number(r.project_id) === project.id);
        return k ? { personId: k.person_id == null ? null : Number(k.person_id), name: k.name, movedOn: k.moved_on } : null;
      })(),
      vo: voRows ? (allSosBy.get(project.id) ?? []).reduce((t, s) => { const v = voRows.get(s.doc_no); return v ? { count: t.count + v.count, approved: t.approved + v.approved } : t; }, { count: 0, approved: 0 }) : null,
      stage: stageBy.get(project.id) ?? null,
    });
  }
  return out;
}

/** A project's billing over all its contracts: the main (first) contract's instalments, with the contract sum,
    money received and VO total of every contract added up. */
function combinedBilling(list: BillingFacts[]): BillingFacts {
  const [main, ...rest] = list;
  if (rest.length === 0 || !main.available) return main;
  const add = (pick: (b: BillingFacts) => number | null | undefined) => list.reduce((t, b) => t + (b.available ? Number(pick(b) ?? 0) : 0), 0);
  return { ...main, contractSen: add((b) => b.contractSen), receivedTotalSen: add((b) => b.receivedTotalSen), voTotalSen: add((b) => b.voTotalSen) };
}

/** VOs per sales order by the VO tab's own rule (voWords.ts): the renovation VOs and the order's own amendments (one
    raised by a VO is that VO), approved or draft; closed ones are left out. Null when a table is missing. */
export async function loadVoCounts(db: Db, docNos: readonly string[]): Promise<Map<string, VoSummary> | null> {
  const out = new Map<string, VoSummary>();
  if (docNos.length === 0) return out;
  try {
    const res = await rows<{ so_doc_no: string; kind: string; status: string; resolution: string | null; n: number }>(db,
      `SELECT so_doc_no, kind, status, resolution, count(*)::int AS n FROM (
         SELECT so_doc_no, 'vo' AS kind, status::text AS status, NULL::text AS resolution
           FROM scm.reno_variation_orders WHERE so_doc_no IN (SELECT jsonb_array_elements_text(?::text::jsonb))
         UNION ALL
         SELECT a.so_doc_no, 'amendment' AS kind, a.status::text AS status, a.resolution
           FROM scm.so_amendments a
          WHERE a.so_doc_no IN (SELECT jsonb_array_elements_text(?::text::jsonb))
            AND NOT EXISTS (SELECT 1 FROM scm.reno_variation_orders v WHERE v.amendment_id = a.id)
       ) x GROUP BY so_doc_no, kind, status, resolution`, ids(docNos), ids(docNos));
    const bySo = new Map<string, VoBucket[]>();
    for (const r of res) {
      const [, bucket] = r.kind === "vo" ? renoVoStatus(r.status) : amendmentStatus(r.status, r.resolution);
      bySo.set(r.so_doc_no, [...(bySo.get(r.so_doc_no) ?? []), ...Array.from({ length: Number(r.n) }, () => bucket)]);
    }
    for (const [doc, buckets] of bySo) {
      const t = voTally(buckets);
      out.set(doc, { count: t.count, approved: t.approved });
    }
    return out;
  } catch (e) {
    if (isMissingRelation(e)) return null;
    throw e;
  }
}

export { BOARD_CHECKLIST_KEYS };

interface LineDbRow {
  stage_code: string | null;
  supply_by_owner: boolean;
  supplier_id: string | null;
  unit_cost_sen: number;
  room: string;
  omitted_by_vo_id: string | null;
  so_item_id: string;
  doc_no: string;
  qty: number;
  item_code: string | null;
  description: string | null;
  category: string | null;
  category_group: string | null;
  sub_category: string | null;
}

/** Contract lines per the integration contract: reno_doc_lines (owner SO, kind ITEM/CHILD)
    joined to live SO items and their products. VO-omitted lines are returned flagged. */
export async function loadContractLines(db: Db, docNos: readonly string[]): Promise<{ lines: RawLine[] | null }> {
  if (docNos.length === 0) return { lines: [] };
  let res: LineDbRow[];
  try {
    res = await rows<LineDbRow>(db,
      `WITH secs AS (
         SELECT s.id AS sid, s.so_doc_no AS doc_no
           FROM scm.reno_doc_sections s
          WHERE s.so_doc_no IN (SELECT jsonb_array_elements_text(?::text::jsonb))
       )
       SELECT l.stage_code, l.supply_by_owner, l.supplier_id::text AS supplier_id, l.unit_cost_sen, l.room, l.omitted_by_vo_id::text AS omitted_by_vo_id,
              i.id::text AS so_item_id, secs.doc_no, i.qty, i.item_code, i.description, p.category, p.category_group, p.sub_category
         FROM scm.reno_doc_lines l
         JOIN secs ON secs.sid = l.section_id
         JOIN scm.mfg_sales_order_items i ON i.id = l.so_item_id AND i.cancelled = false
         LEFT JOIN LATERAL (SELECT mp.category::text AS category, mp.category_group, mp.sub_category FROM scm.mfg_products mp
                             WHERE mp.code = i.item_code ORDER BY mp.company_id = i.company_id DESC LIMIT 1) p ON true
        WHERE upper(coalesce(l.kind, '')) IN ('ITEM', 'CHILD')`, ids(docNos));
  } catch (e) {
    if (isMissingRelation(e)) return { lines: null };
    throw e;
  }
  return {
    lines: res.map((r) => {
      const groupRaw = r.category_group ? String(r.category_group).toUpperCase() : null;
      const group: CatalogGroup | null = isCatalogGroup(groupRaw) ? groupRaw : categoryGroupOf(r.category);
      return {
        soItemId: r.so_item_id,
        soDocNo: r.doc_no,
        category: r.category,
        group,
        subCategory: r.sub_category ? String(r.sub_category).toUpperCase() : null,
        stageOverride: r.stage_code,
        supplyByOwner: r.supply_by_owner,
        needsPod: needsPurchaseOrder({
          itemCode: r.item_code, supplyByOwner: r.supply_by_owner,
          category: r.category, subCategory: r.sub_category, supplierId: r.supplier_id, unitCostSen: Number(r.unit_cost_sen),
        }),
        qty: Number(r.qty ?? 0),
        room: r.room,
        description: r.description,
        itemCode: r.item_code,
        omitted: r.omitted_by_vo_id != null,
        supplierId: r.supplier_id,
      };
    }),
  };
}

/** Customer instalments per SO with billed and received amounts, from phase 2's
    own billingViews (scm/lib/renovation-billing.ts): this file never works out an
    amount itself. Missing phase-2 tables (an environment whose migrations lag)
    read as "billing not available", which keeps the hardware gate closed. */
export async function loadBilling(db: Db, sos: readonly SoRow[], pre?: Promise<Map<string, BillingView> | null>): Promise<Map<string, BillingFacts>> {
  const out = new Map<string, BillingFacts>();
  if (sos.length === 0) return out;
  const views = await (pre ?? billingViewsOrMissing(db, sos.map((s) => s.doc_no)));
  if (!views) {
    for (const so of sos) out.set(so.doc_no, { available: false, unavailableReason: "table_missing", contractSen: so.local_total_sen ?? null, instalments: [] });
    return out;
  }
  for (const so of sos) {
    const v = views.get(so.doc_no);
    out.set(so.doc_no, v ? billingFactsOf(v) : { available: false, unavailableReason: "so_missing", contractSen: null, instalments: [] });
  }
  return out;
}

/** Phase 2's billing views of these contracts; null when its tables are missing (any other error is thrown). */
export async function billingViewsOrMissing(db: Db, docNos: readonly string[]): Promise<Map<string, BillingView> | null> {
  try {
    return await billingViews(renoDbFromD1(db), docNos);
  } catch (e) {
    if (isMissingRelation(e)) return null;
    throw e;
  }
}

/** Phase 2's billing view in the shape the stage prompts, gate and board read. */
export function billingFactsOf(v: BillingView): BillingFacts {
  return {
    available: true,
    contractSen: v.revisedContractSen,
    receivedTotalSen: v.receivedSen,
    waitingTotalSen: v.waitingSen,
    voTotalSen: v.voTotalSen,
    instalments: v.instalments.map((i): InstalmentFact => ({
      id: i.id,
      seq: i.seq,
      label: i.label || `Instalment ${i.seq}`,
      pctBp: i.pctBp,
      description: i.description || null,
      stageCode: i.stageCode,
      trigger: normTrigger(i.trigger),
      /* An instalment AutoCount invoiced before go-live is billed (there), its share of that invoicing due, and what was
         paid on it there received (renovation-billing paidBeforeGoLiveSen, chew 23 Nov 2026): never prompted to bill. */
      billedSen: i.bill ? i.bill.amountSen : i.billedBeforeGoLive ? Number(i.beforeGoLiveSen) || 0 : 0,
      receivedSen: i.bill ? (i.bill.kind === "INVOICE" ? i.bill.paidSen : 0) : i.billedBeforeGoLive ? Number(i.paidBeforeGoLiveSen) || 0 : 0,
      dueSen: i.bill ? i.bill.amountSen : i.billedBeforeGoLive ? Number(i.beforeGoLiveSen) || 0 : i.amountSen,
      billed: i.bill !== null || i.billedBeforeGoLive === true,
    })),
  };
}
