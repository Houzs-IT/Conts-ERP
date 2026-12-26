import { money } from "../projects/renovation/renovationModel";
import type { HandoverCheck } from "./renovationBetaHandoverApi";

/** What is still open when the customer signs, said in the Hand over dialog (walk W2-20: the dialog said "Tasks not
 *  finished yet stay open" and named nothing, though 15 of 16 checklist items were unmarked and RM 1,525.00 was still
 *  to collect). It tells and never stops the handover: the owner allows a handover with work still open (7 Nov 2026).
 *  `toCollectSen` is null when money is hidden from the person. */
export function handoverStillOpen(o: { openDefects: number; check: HandoverCheck | null; checksShown: boolean; toCollectSen: number | null }): string[] {
  const lines: string[] = [];
  if (o.openDefects > 0) lines.push(`${o.openDefects} defect${o.openDefects === 1 ? "" : "s"} still open.`);
  if (o.checksShown) {
    if (!o.check) lines.push("No handover check was done.");
    else if (!o.check.completedAt) {
      const left = o.check.progress.total - o.check.progress.checked;
      if (left > 0) lines.push(`Handover check "${o.check.templateName}": ${left} of ${o.check.progress.total} items not marked yet.`);
    }
  }
  if (o.toCollectSen != null && o.toCollectSen > 0) lines.push(`${money(o.toCollectSen)} still to collect.`);
  return lines;
}
