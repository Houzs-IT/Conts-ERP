/* One row of the simplified project board (owner decisions 11 Oct 2026, decision 7):
   Building, Project, SO no., Sales, Contract total, Received (%), Status (step +
   hold flag), Furniture / Reno-item arrival, Key holder, VO, Handover date.
   Also the shape GET /api/renovation/board-rows serves to the Project Monitor.
   Pure: built from loaded facts and the computed view. */

import { HOLD_FLAG_LABEL } from "../../scm/shared/renovation-stages";
import type { ProjectFacts } from "./load";
import type { ProjectView } from "./view";
import type { SupplyCondition } from "./conditions";
import { dayOf } from "./projectDates";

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
  designer: { personId: number | null; name: string | null };
  renoPic: { personId: number | null; name: string | null };
  /** sen; null when there is no SO, or money is hidden from this user */
  contractSen: number | null;
  receivedSen: number | null;
  receivedPct: number | null;
  moneyHidden: boolean;
  step: { key: string; label: string; index: number; count: number; manual: boolean };
  hold: { flag: string; label: string; note: string | null } | null;
  /** "IN DEFECT · Renovation" style status text, the hold flag first */
  statusText: string;
  furnitureArrival: SupplyCondition | null;
  renoItemArrival: SupplyCondition | null;
  keyHolder: { personId: number | null; name: string | null; movedOn: string } | null;
  vo: { has: boolean; count: number; approved: number } | null;
  handoverDate: string | null;
  plannedHandoverDate: string | null;
  /** The catalog categories on this project's sales orders and whether each is complete: the project list's Renovation
      layer filters on them (owner, 19 Nov 2026). */
  renovationCategories: Array<{ code: string; done: boolean }>;
  /** the day the project was created; filled by the app (projectDates.ts) */
  startDate: string | null;
  /** the day it reached Closed; null while it is not Closed */
  endDate: string | null;
  /** the current step against its SLA (stepSla.ts); null before migration 0121 or in Closed */
  sla: { days: number | null; daysIn: number | null; overdueBy: number | null; enteredOn: string | null } | null;
  redFlagCount: number;
  /** the red flags themselves (code + text), the same set redFlagCount counts */
  redFlags: Array<{ code: string; text: string }>;
  archived: boolean;
  source: string;
  sourceRef: string | null;
}

export function boardRowOf(f: ProjectFacts, v: ProjectView, opts: { hideMoney: boolean }): RenovationBoardRow {
  const p = f.project;
  const holdLabel = v.hold ? HOLD_FLAG_LABEL[v.hold.flag] : null;
  const shownFlags = opts.hideMoney ? v.redFlags.filter((r) => r.code !== "billing_due") : v.redFlags;
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    building: p.building,
    unitNo: p.unit_no,
    customerName: p.customer_name,
    soDocNo: f.so?.doc_no ?? null,
    soDate: f.so?.so_date ?? null,
    sales: { personId: p.sales_person_id ?? null, name: p.sales_person_name ?? f.so?.agent ?? p.salesperson_name ?? null },
    designer: { personId: p.designer_person_id ?? null, name: p.designer_person_name ?? null },
    renoPic: { personId: p.reno_pic_person_id ?? null, name: p.reno_pic_person_name ?? null },
    contractSen: opts.hideMoney ? null : v.money.contractSen,
    receivedSen: opts.hideMoney ? null : v.money.receivedSen,
    receivedPct: opts.hideMoney ? null : v.money.receivedPct,
    moneyHidden: opts.hideMoney,
    step: { key: v.flow.current, label: v.flow.currentLabel, index: v.flow.currentIndex, count: v.flow.steps.length, manual: v.flow.manualInEffect },
    hold: v.hold && holdLabel ? { flag: v.hold.flag, label: holdLabel, note: v.hold.note } : null,
    statusText: [holdLabel, v.flow.currentLabel].filter(Boolean).join(" · "),
    furnitureArrival: v.conditions.furniture?.condition ?? null,
    renoItemArrival: v.conditions.renoItem?.condition ?? null,
    keyHolder: v.keyHolder,
    vo: v.vo ? { has: v.vo.count > 0, count: v.vo.count, approved: v.vo.approved } : null,
    /* dayOf, not String(...).slice(0, 10): postgres.js hands timestamps over as Date objects, whose string starts
       "Mon Jul 14" (the list showed 2001/07/14 for every imported handover). */
    handoverDate: dayOf(f.handover?.signed_at) ?? dayOf(p.handed_over_at),
    plannedHandoverDate: p.planned_handover_date,
    renovationCategories: v.stageLayers.renovation.categories.filter((c) => c.onProject).map((c) => ({ code: c.code, done: c.done })),
    startDate: dayOf(p.start_date) ?? dayOf(p.created_at),
    endDate: v.flow.current === "closed" ? dayOf(p.end_date) : null,
    sla: f.stepSla && v.flow.current !== "closed" ? { days: f.stepSla.days, daysIn: f.stepSla.daysIn, overdueBy: f.stepSla.overdueBy, enteredOn: f.stepSla.enteredOn } : null,
    redFlagCount: shownFlags.length,
    redFlags: shownFlags.map((r) => ({ code: r.code, text: r.text })),
    archived: !!p.archived_at,
    source: p.source ?? "app",
    sourceRef: p.source_ref ?? null,
  };
}
