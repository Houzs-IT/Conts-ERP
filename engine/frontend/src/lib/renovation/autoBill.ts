/* What the screens say of the renovation invoices the system issues by itself (owner, 29 Dec 2026; the rule is the
   backend's scm/lib/renovation-auto-bill). */
import { fmtDate, fmtSen } from '../../vendor/shared/format';

export interface IssuedInvoice {
  soDocNo: string; seq: number; label: string; invoiceNumber: string; amountSen: number; invoiceDate: string;
  /** Why its journal did not post; null when it did. */
  notPosted: string | null;
}

/** An instalment paid in full with no invoice, and the date its invoice would carry. */
export interface ReadyStage { seq: number; label: string; amountSen: number; invoiceDate: string }

/** `on`: the company lets the system issue them. `held`: not on this contract. `ready`: what it would issue now. */
export interface AutoBillState { on: boolean; held: boolean; heldBy: string | null; heldAt: string | null; ready: ReadyStage[] }

export const stageName = (s: { seq: number; label: string }): string => s.label || `Instalment ${s.seq}`;

/** "1st payment RM 1,000.00 dated 02/12/2026, 2nd payment RM 3,000.00 dated 06/12/2026" */
export const readyStagesText = (stages: readonly ReadyStage[]): string =>
  stages.map((s) => `${stageName(s)} ${fmtSen(s.amountSen)} dated ${fmtDate(s.invoiceDate)}`).join(', ');

/** A sentence for each invoice, with why its journal is not in the books when it is not. */
export const issuedText = (invoices: readonly IssuedInvoice[]): string => invoices.map((i) => {
  const journal = i.notPosted ? ` Its journal is not posted yet (${i.notPosted}); Self-check lists it.` : '';
  return `Sales invoice ${i.invoiceNumber} issued for ${stageName(i)}: ${fmtSen(i.amountSen)}, dated ${fmtDate(i.invoiceDate)}.${journal}`;
}).join(' ');
