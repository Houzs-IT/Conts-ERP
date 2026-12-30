// Conts only (not part of Houzs's code): one petty cash claim holding several receipts, as one line per receipt
// (finance, 29 Dec 2026). The bill reader Scan bills uses reads each page; this decides what of it lands on the lines.
// Nothing here is saved: finance corrects the lines and checks the claim. Pure, so it is tested on its own.
import { upperFill } from "../vendor/scm/lib/ocr-fill";
import { NOT_A_BILL_LABEL, isNotABill, repeatsOf } from "../vendor/scm/lib/bill-pile-sort";
import type { ExtractedBill } from "../vendor/scm/lib/payment-voucher-queries";
import { purposeOfNew, purposeOfSaved, purposePayload, type PurposeDraft, type SideOf } from "./VoucherLineFor";
import type { ClaimLine, SplitDraft, SplitDraftLine } from "./claimsQueries";

export type SplitLine = PurposeDraft & {
  rid: number;
  /** The claim's own line it comes from: its PO and its job stay with it. */
  from: ClaimLine | null;
  /** The page it was read from. */
  page: number | null;
  description: string; accountCode: string; amountSen: number;
};
type OkBill = Extract<ExtractedBill, { ok: true }>;

const targetOf = (l: ClaimLine) => JSON.stringify([l.department, l.subDepartmentId ?? null, l.unitId, l.projectId, l.maintenanceIssueId]);
const lineFrom = (l: ClaimLine, rid: number): SplitLine => ({
  ...purposeOfSaved(l), rid, from: l, page: null, description: l.description ?? "", accountCode: l.accountCode ?? "", amountSen: l.amountSen,
});

/** The claim as handed in, a line each. */
export const linesAsSent = (sent: readonly ClaimLine[]): SplitLine[] => sent.map((l, i) => lineFrom(l, i + 1));

/** The next line's number: never one already used, so a line removed gives its number to no other. */
export const nextRid = (lines: readonly SplitLine[]): number => Math.max(0, ...lines.map((l) => l.rid)) + 1;

/** An empty line under the others, for what the line above it is for. */
export function addedLine(lines: readonly SplitLine[]): SplitLine {
  const above = lines.at(-1);
  return { ...purposeOfNew(lines), ...(above?.legacy ? { legacy: true, saved: above.saved } : {}), rid: nextRid(lines), from: above?.from ?? null, page: null, description: "", accountCode: "", amountSen: 0 };
}

/** The pages as read, a line per receipt, and what finance has to look at. The claim's own lines stay when the pages say
 *  no more than they do. Each line's department, unit and project are the claim's: those of its line of the same amount,
 *  else what every line of the claim is for, else left to choose. */
export function linesFromReads(sent: readonly ClaimLine[], reads: readonly ExtractedBill[], accounts: ReadonlySet<string>): { lines: SplitLine[]; notes: string[] } {
  const ok = reads.filter((r): r is OkBill => r.ok);
  const repeats = repeatsOf([...ok]);
  const notes: string[] = [];
  const found: { page: number; description: string; amountSen: number; accountCode: string }[] = [];
  for (const r of reads) {
    const page = r.index + 1;
    if (!r.ok) { notes.push(`Page ${page} could not be read.`); continue; }
    const ex = r.extraction;
    if (isNotABill(ex)) { notes.push(`Page ${page} is left out: ${NOT_A_BILL_LABEL[ex.documentKind] ?? "not a receipt"}.`); continue; }
    const first = repeats.get(r.index);
    if (first != null) { notes.push(`Page ${page} is left out: it repeats page ${first + 1}.`); continue; }
    const known = r.memory?.debitAccountCode ?? "";
    const accountCode = accounts.has(known) ? known : "";
    const bought = ex.lines.filter((l): l is { description: string | null; amountSen: number } => l.amountSen != null && l.amountSen > 0);
    if (ex.severalReceipts && bought.length > 1) {
      for (const l of bought) found.push({ page, description: upperFill(l.description) ?? "", amountSen: l.amountSen, accountCode });
    } else if (ex.totalSen != null && ex.totalSen > 0) {
      const what = upperFill(ex.summary) ?? upperFill(bought.length === 1 ? bought[0]!.description : null);
      found.push({ page, description: [upperFill(ex.vendorName), what].filter(Boolean).join(" - ").slice(0, 300), amountSen: ex.totalSen, accountCode });
    } else notes.push(`Page ${page} shows no total: add its line if it is a receipt.`);
  }
  if (found.length === 0 || found.length < sent.length) return { lines: linesAsSent(sent), notes };
  const alike = sent.length > 0 && new Set(sent.map(targetOf)).size === 1;
  const left = [...sent];
  const lines = found.map((f, i): SplitLine => {
    const at = left.findIndex((l) => l.amountSen === f.amountSen);
    const from = at >= 0 ? left.splice(at, 1)[0]! : alike ? sent[0]! : null;
    return { ...(from ? purposeOfSaved(from) : purposeOfNew([])), rid: i + 1, from, page: f.page, description: f.description || from?.description || "", accountCode: from?.accountCode || f.accountCode, amountSen: f.amountSen };
  });
  return { lines, notes };
}

/** The lines as a draft keeps them, whatever they still miss. */
export const linesToKeep = (lines: readonly SplitLine[], sideOf: SideOf): SplitDraftLine[] => lines.map((l) => {
  const p = purposePayload(l, sideOf(l.projectId));
  return { fromId: l.from?.id ?? null, page: l.page, description: l.description, accountCode: l.accountCode, amountSen: l.amountSen,
    department: p.department, subDepartmentId: p.subDepartmentId ?? null, unitId: p.unitId, projectId: p.projectId };
});
/** A draft's lines again; null when the claim's own lines have changed since it was saved. A line with no department yet
 *  still asks for one, as when it was added. */
export function linesFromDraft(sent: readonly ClaimLine[], draft: SplitDraft): SplitLine[] | null {
  const byId = new Map(sent.flatMap((l) => (l.id ? [[l.id, l] as const] : [])));
  if (draft.lines.some((l) => l.fromId && !byId.has(l.fromId))) return null;
  return draft.lines.map((l, i) => {
    const from = l.fromId ? byId.get(l.fromId)! : null;
    const purpose = purposeOfSaved(l);
    const asClaim = from != null && targetOf({ ...l, maintenanceIssueId: null } as ClaimLine) === targetOf({ ...from, maintenanceIssueId: null });
    return { ...purpose, ...(l.subDepartmentId || asClaim ? {} : { legacy: undefined, saved: undefined }), rid: i + 1, from, page: l.page, description: l.description, accountCode: l.accountCode, amountSen: l.amountSen };
  });
}

export const totalOf = (lines: readonly SplitLine[]): number => lines.reduce((n, l) => n + l.amountSen, 0);
/** What a line still needs. A project or a unit may stay empty, as on a voucher line. */
export const needs = (l: SplitLine) => ({
  description: !l.description.trim(), account: !l.accountCode, department: !l.saved && !l.legacy && !l.subDepartmentId, amount: !(l.amountSen > 0),
});
export const unfinished = (lines: readonly SplitLine[]): number => lines.filter((l) => Object.values(needs(l)).some(Boolean)).length;

/** The lines as the check takes them. A job stays while the line is for the unit it was. */
export const linesToSend = (lines: readonly SplitLine[], sideOf: SideOf) => lines.map((l) => {
  const p = purposePayload(l, sideOf(l.projectId));
  return {
    ...(l.from?.id ? { id: l.from.id } : {}), ...p, maintenanceIssueId: l.from && l.from.unitId === p.unitId ? l.from.maintenanceIssueId : null,
    accountCode: l.accountCode, amountSen: l.amountSen, description: l.description.trim(),
  };
});
