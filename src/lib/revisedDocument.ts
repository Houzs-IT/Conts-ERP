/* A supplier's revised quotation or invoice on a request finance already booked (finance, 31 Dec 2026; engine
   conts/request-revisions.ts). The person sends it from My claims; the reviewer puts the purchase order right; finance
   checks the lines and accepts it, and the AP invoice and what is still to pay follow. */
import type { StatusTone } from './status';

/** Money in words is format.ts `rm`, handed in by the screen: node cannot load that file in the tests. */
type Rm = (sen: number) => string;

export type RevisionKind = 'QUOTATION' | 'INVOICE';
export interface Revision {
  id: string; requestId: string; no: number; kind: RevisionKind; status: 'REVIEW' | 'FINANCE' | 'RETURNED' | 'WITHDRAWN' | 'ACCEPTED'; oldTotalSen: number; newTotalSen: number;
  note: string; sentAt: string; sentBy: string | null; reviewedBy: string | null; reviewedAt: string | null; decidedBy: string | null; decidedAt: string | null; reason: string | null;
}
interface Bill { id: string; invoiceNumber: string; provisional: boolean; totalSen: number; paidSen: number; status: string }
export interface Revisable {
  type: string; status: string; amountSen: number; note: string | null; fromBills?: boolean; parentRequestNo?: string | null;
  apInvoice?: Bill | null; splitInvoices?: Bill[]; revisions?: Revision[];
}

export const kindWord = (k: RevisionKind): string => (k === 'INVOICE' ? 'invoice' : 'quotation');
export const waitingOf = (q: { revisions?: Revision[] }): Revision | null => (q.revisions ?? []).find(r => r.status === 'REVIEW' || r.status === 'FINANCE') ?? null;
const LIVE = new Set(['SUBMITTED', 'PART_PAID', 'PAID']);
/** One booked as an AP invoice takes a revised document, one at a time; before that, Edit on the request does it. */
export const canRevise = (q: Revisable): boolean =>
  !!q.apInvoice && q.apInvoice.status !== 'CANCELLED' && !q.parentRequestNo && !q.fromBills && LIVE.has(q.status) && !waitingOf(q);

/** Paid so far as the person sees it: on the invoice, or a deposit its own voucher paid. */
export const paidOf = (q: Revisable): number => Math.max(q.apInvoice?.paidSen ?? 0, q.type === 'DEPOSIT' && q.status === 'PAID' ? q.amountSen : 0);

/** The figures before and after, as the person types the new total. `deposit` only while nobody has paid it. */
export function figures(q: Revisable, bill: { totalSen: number }, newTotalSen: number) {
  const paid = paidOf(q), unpaid = q.type === 'DEPOSIT' && q.status === 'SUBMITTED';
  /* The percentage the request's note says, else the same share (as the engine: ap-invoice-change.ts depositShare). */
  const pct = /^\s*Deposit ([\d.]+)% of RM/i.exec(q.note ?? '')?.[1];
  const share = !unpaid ? 0 : pct ? Number(pct) / 100 : bill.totalSen > 0 ? q.amountSen / bill.totalSen : 1;
  const deposit = unpaid ? { oldSen: q.amountSen, newSen: Math.max(1, Math.min(newTotalSen, Math.round(newTotalSen * share))), percent: Math.round(share * 1000) / 10 } : null;
  const left = newTotalSen - paid - (deposit?.newSen ?? 0);
  return { paid, differenceSen: newTotalSen - bill.totalSen, deposit, leftSen: Math.max(0, left), owedToUsSen: Math.max(0, -left) };
}

/** What is still missing before it can be sent, or null. */
export function missing(d: { kind: RevisionKind; totalSen: number; note: string; files: number }, bill: { totalSen: number; provisional: boolean }, rm: Rm): string | null {
  if (d.files === 0) return 'Attach the revised quotation or invoice.';
  if (d.totalSen <= 0) return 'Enter the new total, for example 12000.';
  if (d.totalSen === bill.totalSen) {
    return d.kind === 'INVOICE' && bill.provisional ? 'The total has not changed. Send this invoice as the formal invoice, under Invoice owed.'
      : `The total is still ${rm(bill.totalSen)}, so there is nothing to change.`;
  }
  return d.note.trim() ? null : 'Say what changed.';
}

/** The state of each paper on the request, in plain words. */
export function revisionState(r: Revision, all: readonly Revision[]): { label: string; tone: StatusTone } {
  if (r.status === 'REVIEW') return { label: 'With the reviewer', tone: 'warning' };
  if (r.status === 'FINANCE') return { label: 'Waiting for finance', tone: 'warning' };
  if (r.status === 'RETURNED') return { label: 'Sent back', tone: 'danger' };
  if (r.status === 'WITHDRAWN') return { label: 'Taken back', tone: 'neutral' };
  return all.some(x => x.status === 'ACCEPTED' && x.no > r.no) ? { label: 'Replaced, kept', tone: 'neutral' } : { label: 'In use now', tone: 'success' };
}

/* The reviewer's side. */
export interface PoChange { name: string; beforeSen: number; nowSen: number }
export interface PoCard { id: string; poNumber: string; date: string | null; totalSen: number; received: boolean; isNew: boolean; wasTotalSen: number | null; lines: { id: string; name: string; qty: number; sen: number }[]; changes: PoChange[] }
export interface PoGate { state: 'AGREES' | 'LOCKED' | 'OFF'; totalSen: number; gapSen: number }
export interface ReviewRow extends Revision { requestNo: string; supplierName: string; project: string; gate: PoGate; pos: { id: string; poNumber: string; totalSen: number; wasTotalSen: number | null; received: boolean; isNew: boolean; edited: boolean }[] }
export interface ReviewDetail extends Revision {
  requestNo: string; supplierName: string; project: string; oldKind: RevisionKind; read: { vendorName: string | null; totalSen: number | null } | null;
  oldFiles: { id: string; fileName: string; mime: string }[]; newFiles: { id: string; fileName: string; mime: string }[];
  lines: { description: string; oldSen: number; newSen: number }[]; pos: { linked: PoCard[]; suggested: PoCard[]; gate: PoGate };
}
/** What the reviewer still has to do on the PO, or null once it agrees. */
export function poSentence(d: Pick<ReviewDetail, 'kind' | 'newTotalSen' | 'pos'>, rm: Rm): string | null {
  const { linked, gate, suggested } = d.pos, doc = `the revised ${kindWord(d.kind)}`;
  if (gate.state === 'AGREES') return null;
  const got = linked.filter(p => p.received).map(p => p.poNumber).join(', ');
  if (gate.state === 'LOCKED') return `Goods are already received on ${got}, so it cannot be lowered here. Send it on; finance handles the reduction.`;
  if (linked.length === 0) return suggested.length ? null : 'There is no PO for this job yet. Issue one in Purchase orders, and it shows here.';
  if (got && gate.gapSen > 0 && linked.every(p => p.received)) return `Goods are received on ${got}, so it is locked. Issue a new PO for the extra ${rm(gate.gapSen)}, and it shows here.`;
  return `The PO is ${rm(gate.totalSen)} and ${doc} is ${rm(d.newTotalSen)}: ${rm(Math.abs(gate.gapSen))} ${gate.gapSen > 0 ? 'missing' : 'too much'}. Open the PO and change it there.`;
}
