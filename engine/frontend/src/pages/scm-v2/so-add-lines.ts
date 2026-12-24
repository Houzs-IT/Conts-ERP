import { emptySoLine, type SoLineDraft } from '../../vendor/scm/components/SoLineCard';
import type { DocSection } from '../../lib/renovation/api';
import { packageIntoForm } from './renovationQuotationForm';
import {
  lineWriteFailure,
  namedFailures,
  type LineWriteFailure,
} from '../../vendor/scm/lib/line-write-failures';

export type { LineWriteFailure };

export type StagedAddLine = {
  key: string;
  idempotencyKey: string;
  draft: SoLineDraft;
};

export const stagedAddLabel = (position: number): string => `New line ${position}`;

export function patchStagedAdd(
  list: StagedAddLine[],
  key: string,
  patch: Partial<SoLineDraft>,
): StagedAddLine[] {
  const out = list.map((row) => (
    row.key === key ? { ...row, draft: { ...row.draft, ...patch } } : row
  ));
  return out.some((row, i) => row !== list[i]) ? out : list;
}

export function dropStagedAdd(list: StagedAddLine[], key: string): StagedAddLine[] {
  const out = list.filter((row) => row.key !== key);
  return out.length === list.length ? list : out;
}

export function cascadeStagedDeliveryDate(
  list: StagedAddLine[],
  next: string | null,
): StagedAddLine[] {
  const out = list.map((row) => {
    const d = row.draft;
    if (d.lineDeliveryDateOverridden || (d.lineDeliveryDate ?? null) === next) return row;
    return { ...row, draft: { ...d, lineDeliveryDate: next } };
  });
  return out.some((row, i) => row !== list[i]) ? out : list;
}

export const stagedAddDrafts = (list: StagedAddLine[]): SoLineDraft[] =>
  list.map((row) => row.draft);

export const namedStagedAdds = (list: StagedAddLine[]): StagedAddLine[] =>
  list.filter((row) => row.draft.itemCode.trim() !== '');

export function firstBlankStagedAdd(list: StagedAddLine[]): number | null {
  const i = list.findIndex((row) => row.draft.itemCode.trim() === '');
  return i === -1 ? null : i + 1;
}

export const isUntouchedStagedAdd = (row: StagedAddLine): boolean =>
  !row.draft.itemCode.trim() && !row.draft.description.trim() && !row.draft.remark.trim();

export function stagedAddsFromPackage(
  sections: readonly DocSection[],
  rooms: readonly string[],
  lineDeliveryDate: string | null,
  newKey: () => string,
): { rooms: string[]; rowRoom: Record<string, string>; adds: StagedAddLine[] } {
  const fromPackage = packageIntoForm(sections, rooms, rooms[rooms.length - 1] ?? '', newKey);
  return {
    rooms: fromPackage.rooms,
    rowRoom: fromPackage.lineRoom,
    adds: fromPackage.lines.map(({ rid, ...packageLine }) => ({
      key: rid,
      idempotencyKey: newKey(),
      draft: { ...emptySoLine(), ...packageLine, priceAuthored: true, lineDeliveryDate, lineDeliveryDateOverridden: false },
    })),
  };
}

export type SettledLineWrites<T> = { done: T[]; failures: LineWriteFailure[] };

export type LineWriteJob<T> = {
  label: string;
  value: T;
  run: () => Promise<unknown>;
};

export async function settleParallelLineWrites<T>(
  jobs: LineWriteJob<T>[],
): Promise<SettledLineWrites<T>> {
  const settled = await Promise.allSettled(jobs.map((job) => job.run()));
  const done: T[] = [];
  const failures: LineWriteFailure[] = [];
  settled.forEach((res, i) => {
    const job = jobs[i]!;
    if (res.status === 'fulfilled') done.push(job.value);
    else failures.push(lineWriteFailure(job.label, res.reason));
  });
  return { done, failures };
}

/** Staged ADDs — ONE AT A TIME, and deliberately so. POST /:docNo/items is a
 *  read-modify-write against the order twice over:
 *
 *    · `soMainMixIntroduced` (mfg-sales-orders.ts:854) reads the SO's current
 *      lines and returns `mix(after) && !mix(before)`. Two concurrent adds each
 *      see a pre-state without the other, so a sofa and a bedframe posted
 *      together BOTH pass the guard whose whole job is to reject that pair.
 *    · `line_no` is `SELECT max(line_no) ... LIMIT 1` then `+ 1`
 *      (mfg-sales-orders.ts:8032). Concurrent adds read the same max and write
 *      the same number.
 *
 *  It also keeps going past a failure. Aborting at the first refusal is what
 *  loses work invisibly: the operator staged four lines, one is rejected, and
 *  the other three were never attempted and never mentioned. */
export async function settleSequentialLineWrites<T>(
  jobs: LineWriteJob<T>[],
): Promise<SettledLineWrites<T>> {
  const done: T[] = [];
  const failures: LineWriteFailure[] = [];
  for (const job of jobs) {
    try {
      await job.run();
      done.push(job.value);
    } catch (e) {
      failures.push(lineWriteFailure(job.label, e));
    }
  }
  return { done, failures };
}

export async function runSoLineWrites<A>(stages: {
  deletes: LineWriteJob<unknown>[];
  updates: LineWriteJob<unknown>[];
  adds: LineWriteJob<A>[];
  onAddsLanded: (landed: A[]) => void;
}): Promise<void> {
  const staged = stages.adds.length;
  for (const jobs of [stages.deletes, stages.updates]) {
    const { failures } = await settleParallelLineWrites(jobs);
    if (failures.length > 0) throw new Error(lineWriteErrorMessage(failures, staged));
  }
  const { done, failures } = await settleSequentialLineWrites(stages.adds);
  if (done.length > 0) stages.onAddsLanded(done);
  if (failures.length > 0) throw new Error(lineWriteErrorMessage(failures, failures.length));
}

export function lineWriteErrorMessage(
  failures: LineWriteFailure[],
  stillStaged: number,
): string {
  const head = namedFailures(failures);
  if (stillStaged <= 0) return `${head}.`;
  const noun = stillStaged === 1 ? 'new line is' : 'new lines are';
  return `${head}. Your ${stillStaged} ${noun} still on screen and not saved yet.`;
}

export function visibleLineCounts(args: {
  isEditing: boolean;
  itemIds: string[];
  editingDraftIds: string[];
  stagedAdds: number;
}): { persisted: number; total: number } {
  if (!args.isEditing) {
    return { persisted: args.itemIds.length, total: args.itemIds.length };
  }
  const kept = new Set(args.editingDraftIds);
  const persisted = args.itemIds.filter((id) => kept.has(id)).length;
  return { persisted, total: persisted + args.stagedAdds };
}
