import { categoryGroupOf, defaultStageOf, siteGroupOf, type CatalogGroup } from "../../scm/shared/renovation-catalog";
import {
  AUTO_SKIP_RULE,
  RENO_STAGES,
  STAGE_LABEL,
  UNSKIPPABLE,
  isStageKey,
  stageSeq,
  type StageKey,
} from "../../scm/shared/renovation-stages";

export type StageState = "not_started" | "in_progress" | "done" | "skipped";
export type SkipSource = "manual" | "type" | "auto";

export interface StoredStage {
  stage_key: string;
  state: string;
  skip_reason?: string | null;
  skipped_by?: number | null;
  skipped_at?: string | null;
  started_at?: string | null;
  started_by?: number | null;
  done_at?: string | null;
  done_by?: number | null;
  planned_start?: string | null;
  planned_end?: string | null;
}

export interface ContractLine {
  soItemId: string;
  category: string | null;
  group: CatalogGroup | null;
  subCategory: string | null;
  stageOverride: string | null;
  supplyByOwner: boolean;
  needsPod?: boolean;
  qty: number;
  room: string | null;
  description: string | null;
  itemCode: string | null;
}

export interface StageView {
  key: StageKey;
  label: string;
  seq: number;
  inType: boolean;
  state: StageState;
  skipSource: SkipSource | null;
  skipReason: string | null;
  skippedBy: number | null;
  skippedAt: string | null;
  startedAt: string | null;
  doneAt: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
  skippable: boolean;
  ownedLineIds: string[];
}

export interface DeriveStageInput {
  typeStageKeys: readonly string[] | null;
  stored: readonly StoredStage[];
  lines: readonly ContractLine[] | null;
}

type GroupFacts = Pick<ContractLine, "group" | "category"> & { subCategory?: string | null };

export function lineGroup(line: GroupFacts): CatalogGroup | null {
  return siteGroupOf(line.group ?? categoryGroupOf(line.category), line.subCategory);
}

export function lineHomeStage(line: GroupFacts & Pick<ContractLine, "stageOverride">): StageKey | null {
  if (isStageKey(line.stageOverride)) return line.stageOverride;
  const group = lineGroup(line);
  if (group) return defaultStageOf(group);
  return defaultStageOf(line.category);
}

function autoSkipped(key: StageKey, lines: readonly ContractLine[] | null): boolean {
  if (lines === null) return false;
  const rule = AUTO_SKIP_RULE[key];
  if (!rule) return false;
  return !lines.some((l) => {
    const g = lineGroup(l);
    return g !== null && rule.includes(g);
  });
}

function normState(s: string | null | undefined): StageState {
  return s === "in_progress" || s === "done" || s === "skipped" ? s : "not_started";
}

export function deriveStageViews(input: DeriveStageInput): StageView[] {
  const storedBy = new Map<string, StoredStage>();
  for (const s of input.stored) storedBy.set(s.stage_key, s);
  const typeKeys = input.typeStageKeys ? new Set(input.typeStageKeys) : null;

  const views: StageView[] = RENO_STAGES.map((key) => {
    const st = storedBy.get(key);
    const unskippable = UNSKIPPABLE.includes(key);
    const inType = typeKeys ? typeKeys.has(key) || unskippable : true;
    const storedState = normState(st?.state);
    let state: StageState = storedState;
    let skipSource: SkipSource | null = null;
    if (!unskippable) {
      if (storedState === "skipped") skipSource = "manual";
      else if (!inType) skipSource = "type";
      else if (autoSkipped(key, input.lines)) skipSource = "auto";
    }
    if (skipSource) state = "skipped";
    else if (storedState === "skipped") state = "not_started";
    return {
      key,
      label: STAGE_LABEL[key],
      seq: stageSeq(key),
      inType,
      state,
      skipSource,
      skipReason: skipSource === "manual" ? (st?.skip_reason ?? null) : null,
      skippedBy: skipSource === "manual" ? (st?.skipped_by ?? null) : null,
      skippedAt: skipSource === "manual" ? (st?.skipped_at ?? null) : null,
      startedAt: st?.started_at ?? null,
      doneAt: st?.done_at ?? null,
      plannedStart: st?.planned_start ?? null,
      plannedEnd: st?.planned_end ?? null,
      skippable: !unskippable,
      ownedLineIds: [],
    };
  });

  for (const line of input.lines ?? []) {
    const home = lineHomeStage(line);
    if (!home) continue;
    const owner = nextNonSkipped(views, home);
    if (owner) views[stageSeq(owner)]!.ownedLineIds.push(line.soItemId);
  }
  return views;
}

export function nextNonSkipped(views: readonly StageView[], from: StageKey): StageKey | null {
  for (let i = stageSeq(from); i < views.length; i++) {
    if (views[i]!.state !== "skipped") return views[i]!.key;
  }
  return null;
}

export function currentStage(views: readonly StageView[]): StageKey {
  for (const v of views) {
    if (v.state !== "done" && v.state !== "skipped") return v.key;
  }
  return "closed";
}

export type StageSkipRefusal = "unskippable" | "reason_required" | "already_done" | "unknown_stage";

export function manualSkipRefusal(view: StageView | undefined, reason: string | null | undefined): StageSkipRefusal | null {
  if (!view) return "unknown_stage";
  if (!view.skippable) return "unskippable";
  if (String(reason ?? "").trim().length < 3) return "reason_required";
  if (view.state === "done") return "already_done";
  return null;
}
