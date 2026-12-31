/* Client for /api/scm/renovation (engine/backend/src/scm/routes/renovation.ts):
   types, fetchers and react-query hooks for quotations, package templates, the
   renovation contract, billing, variation orders, PO split / schedule, payment
   terms and letterheads. */

import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useDocByRef, useDocNumberInAddress, type DocRefSpec } from '../docRef';
import { authedFetch, humanApiError } from '../../vendor/scm/lib/authed-fetch';
import type { RenoLineKind } from '../../vendor/shared/renovation-money';
import type { PrintFormat } from './print-formats';
import { setDocLetterhead } from './renovation-doc-theme';
import type { ContractOutcome } from '../../conts/newContract';
import { statusLabel, statusVocabulary } from '../../vendor/scm/lib/status-pill';
import { userErrorText } from '../error-sentences';

export type Highlight = 'NONE' | 'GREY' | 'PINK';

export interface DocLine {
  id?: string;
  parentId?: string | null;
  kind: RenoLineKind;
  room: string;
  itemCode: string | null;
  description: string;
  qty: number;
  measure: string | null;
  measureMilli?: number | null;
  measureUom: string | null;
  uom: string | null;
  unitPriceSen: number;
  listPriceSen: number | null;
  discountBp: number;
  amountOverrideSen: number | null;
  isFoc: boolean;
  supplyByOwner: boolean;
  highlight: Highlight;
  supplierId: string | null;
  unitCostSen: number;
  stageCode: string | null;
  /** Package template SLA (owner, 19 Nov 2026): days after the project starts; null = no SLA. */
  processingAfterDays?: number | null;
  deliveryAfterDays?: number | null;
  /** Packages module (owner, 20 Nov 2026): the package the line was added from; screen only, never printed. */
  fromPackageId?: string | null;
  /** A package line's remark and option picks (migration 0493); they travel onto the order line. */
  remark?: string;
  photoUrls?: string[];
  variants?: Record<string, unknown>;
  pageBreakBefore: boolean;
  voChange?: 'ADD' | 'OMIT' | null;
  omitTargetLineId?: string | null;
  omitQty?: number | null;
  // read-only, from the server
  baseSen?: number;
  netSen?: number;
  overridden?: boolean;
  soItemId?: string | null;
  voId?: string | null;
  omittedByVoId?: string | null;
  soItemCancelled?: boolean;
  /** The SO line's listing order (Edit SO / Edit VO drag). */
  soLineNo?: number;
}

export interface DocSection {
  id?: string;
  heading: string;
  bandColor: string | null;
  lumpSumSen: number | null;
  pageBreakBefore: boolean;
  voId?: string | null;
  lines: DocLine[];
}

export interface Instalment {
  id?: string;
  seq: number;
  label: string;
  pctBp: number;
  description: string;
  stageCode: string | null;
  trigger: 'so_confirmed' | 'stage_start' | 'stage_done';
}

export interface DocTotals {
  listSen: number;
  netSen: number;
  docDiscountSen: number;
  finalSen: number;
  totalDiscountSen: number;
  overriddenLines: number;
}

export interface DocHeader {
  printFormat: PrintFormat;
  attention: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  building: string;
  unitNo: string;
  preparedBy: string;
  docDate: string;
  lastAmended: string | null;
  validUntil?: string | null;
  intro: string | null;
  termsNote: string;
  termTemplateId: string | null;
  docDiscountSen: number;
  docDiscountLabel: string;
  promoLines: Array<{ text: string; color?: string | null }>;
  brandId?: number | null;
  /* Quotation customer + property block (mig 0116). */
  siteAddress?: string;
  propertyType?: string;
  layoutLabel?: string;
  bedrooms?: number | null;
  bedroomsText?: string;
  bathrooms?: number | null;
  builtUpSqft?: number | null;
  landAreaSqft?: number | null;
  landSize?: string;
  /* What else a sales order asks for (mig 0234). */
  salespersonId?: string;
  state?: string;
  city?: string;
  postcode?: string;
  country?: string;
  salesLocation?: string;
}

export type QuotationStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'DELETED';

export interface QuotationHead {
  id: string; quoteNo: string; projectId: number | null; brandId: number | null; status: QuotationStatus; currentRev: number;
  acceptedRev: number | null; convertedSoDocNo: string | null; lockedAt: string | null; templateId: string | null; version: number;
  createdAt: string; projectName?: string | null;
}

export interface QuotationListRow extends QuotationHead {
  docNo: string; customerName: string; building: string; unitNo: string; docDate: string; printFormat: PrintFormat; totalSen: number;
  projectCode: string | null; brandName: string | null;
}

export interface Revision {
  id: string; revNo: number; docNo: string; frozenAt: string | null; header: DocHeader; sections: DocSection[];
  instalments: Instalment[]; totals: DocTotals;
}

/** Who cancelled a quotation, on which Malaysian day (YYYY-MM-DD) and why, from its audit log. */
export interface QuotationCancellation {
  by: string | null;
  on: string;
  reason: string | null;
}

export interface QuotationDeletion {
  by: string | null;
  on: string;
  restorableUntil: string;
}

export interface QuotationView {
  quotation: QuotationHead;
  revisions: Array<{ revNo: number; docNo: string; frozenAt: string | null; createdAt: string }>;
  revision: Revision;
  editable: boolean;
  /** Migration 0116 is in: the quotation keeps its site address and property. */
  propertyReady?: boolean;
  /** Set on a cancelled quotation when its audit log says who cancelled it. */
  cancellation?: QuotationCancellation | null;
  deletion?: QuotationDeletion | null;
}

export interface BillRow {
  instalmentId: string; seq: number; kind: 'INVOICE' | 'CREDIT_NOTE' | 'ZERO'; amountSen: number; invoiceDate: string;
  invoiceNumber: string | null; salesInvoiceId: string | null; noteNumber: string | null; creditNoteId: string | null;
  paidSen: number; invoiceStatus: string | null; noteStatus: string | null;
}

export interface BillingInstalment extends Instalment {
  id: string; cumBp: number; bill: BillRow | null; isNext: boolean; amountSen: number;
  /** Covered by what AutoCount invoiced before go-live: never billed here. */
  billedBeforeGoLive?: boolean;
  /** Its share of that invoicing, what was paid on it in AutoCount, and whether that paid it in full (chew, 23 Nov 2026). */
  beforeGoLiveSen?: number; paidBeforeGoLiveSen?: number; paidBeforeGoLive?: boolean;
  /** The part of amountSen that is approved variation-order money, and the VOs it comes from (owner, 27 Dec 2026). */
  voShareSen?: number; voNos?: string[];
}

/** A credit note that lowered the contract. */
export interface ContractCredit {
  creditNoteId: string | null; noteNumber: string | null; amountSen: number; noteDate: string | null; reason: string | null; noteStatus: string | null;
}

export interface BillingView {
  soDocNo: string; status: string; originalContractSen: number; revisedContractSen: number; voTotalSen: number;
  /** Net of contract credit notes, what AutoCount invoiced before go-live included. */
  billedSen: number; billedBeforeGoLiveSen?: number; creditedSen: number; credits: ContractCredit[];
  /** Confirmed by finance (chew, 21 Nov 2026); waitingSen: recorded, not confirmed yet. */
  receivedSen: number; waitingSen?: number; orderPaidSen?: number; orderWaitingSen?: number;
  /** Paid in AutoCount before go-live, inside receivedSen. */
  paidBeforeGoLiveSen?: number;
  nextSeq: number | null; instalments: BillingInstalment[];
}

export type ContractStatus = 'RENO_CONFIRMED' | 'RENO_IN_PROGRESS' | 'RENO_COMPLETED' | 'CLOSED' | 'CANCELLED';

export interface ContractView {
  docNo: string; status: ContractStatus; soDate: string; debtorName: string; projectId: number | null; paidSen: number;
  header: DocHeader & { brandId: number | null; quoteDocNo: string | null; quotationId: string | null; originalContractSen: number; version: number };
  sections: DocSection[];
  instalments: Instalment[];
  variationOrders: Array<{ id: string; voNo: string; seq: number; status: VoStatus; title: string; docDate: string; netSen: number; approvedAt: string | null }>;
  openPoFlags: number;
  totals: DocTotals & { originalContractSen: number; revisedContractSen: number; voTotalSen: number };
  billing: BillingView;
}

export async function soPromoLines(order: unknown): Promise<DocHeader['promoLines']> {
  const { doc_no: docNo, so_kind: soKind } = (order ?? {}) as { doc_no?: unknown; so_kind?: unknown };
  if (soKind !== 'RENOVATION' || typeof docNo !== 'string') return [];
  return (await renoGet<ContractView>(`/sales-orders/${encodeURIComponent(docNo)}`)).header.promoLines;
}

export type VoStatus = 'DRAFT' | 'SENT' | 'APPROVED' | 'CANCELLED';

export interface VoView {
  id: string; voNo: string; soDocNo: string; seq: number; status: VoStatus; title: string; docDate: string; version: number;
  signedName: string | null; signedAt: string | null; approvedAt: string | null; approvedBy: string | null; amendmentId: string | null;
  sections: DocSection[]; totals: { addSen: number; omitSen: number; netSen: number };
  /** The contract's document discount this VO moved, in sen; null when it left the discount alone. */
  discountChange?: { fromSen: number; toSen: number; label: string } | null;
  edits?: VoEdits | null;
  lineSpecs?: Record<string, LineSpec>;
}

export interface LineSpec { variants: Record<string, unknown>; remark: string | null; optionsText: string | null; group: string }

// `variants` is the whole option set after the change, not a patch.
/* `measure` (owner, 2 Dec 2026): a size like 20.5 FT on a SKU sold by length or area; null makes a measured line a count. */
export interface VoLineEdit {
  soItemId: string; qty?: number; measure?: number | null; itemCode?: string; unitPriceSen?: number; remove?: boolean; label?: string;
  variants?: Record<string, unknown>; remark?: string;
}
export interface VoLineAdd { room: string; itemCode: string; qty: number; measure?: number | null; uom?: string | null; unitPriceSen: number; label?: string; fromPackageId?: string | null; remark?: string; variants?: Record<string, unknown> }
export interface VoEdits { lines: VoLineEdit[]; adds: VoLineAdd[] }

export interface PoFlag {
  id: string; action: 'AMEND' | 'CANCEL'; newQty: number | null; status: 'OPEN' | 'RESOLVED'; note: string; createdAt: string;
  resolvedAt: string | null; voNo: string; poNumber: string; purchaseOrderId: string; itemCode: string; qty: number;
}

export type PayableOn = 'ON_CONFIRM' | 'ON_RECEIPT' | 'ON_HANDOVER' | 'MANUAL';
export interface PoSchedule {
  po: { id: string; poNumber: string; status: string; totalSen: number; supplierId: string; supplierName: string | null; fullyReceived: boolean };
  handover: 'handed_over' | 'not_handed_over' | 'unknown';
  instalments: Array<{
    id: string; seq: number; label: string; pctBp: number; amountSen: number; payableOn: PayableOn; releasedAt: string | null;
    releasedBy: string | null; releaseNote: string; paidSen: number; outstandingSen: number; payable: boolean;
    payments: Array<{ id: string; amountSen: number; paidOn: string; note: string; paymentVoucherId: string | null; pvNumber: string | null }>;
  }>;
  totals: { scheduledSen: number; paidSen: number; payableNowSen: number };
}

export interface TermTemplate {
  id: string; kind: 'CUSTOMER' | 'PO'; name: string; brandId: number | null; isDefault: boolean; active: boolean;
  lines: Array<{ seq: number; label: string; pctBp: number; description: string; stageCode: string | null; trigger: string; payableOn: string | null }>;
}

export interface BrandProfile {
  brandId: number; name: string; color: string; logoR2Key: string | null; active: boolean; hasProfile: boolean;
  companyLines: string[]; contactLine: string; bankLine: string; termsLines: string[]; intro: string; signatoryCompany: string;
}

export interface ProductPick {
  code: string; name: string; category: string; group: string | null; subCategory: string | null; uom: string | null;
  costSen: number; sellPriceSen: number; supplierId: string | null; supplierName: string | null;
}

export interface TemplateView {
  id: string; name: string; brandId: number | null; description: string; printFormat: PrintFormat; termTemplateId: string | null;
  docDiscountSen: number; docDiscountLabel: string; promoLines: Array<{ text: string; color?: string | null }>; active: boolean;
  sections: DocSection[]; instalments: Instalment[]; totals: DocTotals;
}

const BASE = '/renovation';
const send = <T>(path: string, method: string, body?: unknown) =>
  authedFetch<T>(`${BASE}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
export const renoGet = <T>(path: string) => authedFetch<T>(`${BASE}${path}`);
export const renoSend = send;

/** Keeps the letterhead the documents print in step with SO Maintenance. A failed read leaves the company's details. */
export async function loadDocLetterhead(): Promise<void> {
  try {
    const { brands } = await renoGet<{ brands: BrandProfile[] }>('/brands');
    const b = brands.find((x) => x.name.trim().toLowerCase() === 'the conts' && x.hasProfile);
    if (b) setDocLetterhead([...b.companyLines, b.contactLine].filter((l) => l.trim()));
  } catch { /* the company's details stay */ }
}

/** The server's machine code and detail on a refusal (authedFetch keeps the raw body on the error). */
export function refusalOf(err: unknown): { code: string | null; message: string; detail: Record<string, unknown> } {
  const e = err as { message?: string; body?: string; status?: number } | null | undefined;
  let detail: Record<string, unknown> = {};
  try { detail = JSON.parse(e?.body ?? '{}'); } catch { /* not JSON */ }
  /* The body read by the same rules as every screen (humanApiError): the server's own sentence when it is plain words,
     otherwise the written sentence for its code; never raw internals. */
  const message = e?.body ? humanApiError(e.status ?? 400, e.body) : (userErrorText(e, 'Something went wrong. Please try again.'));
  return { code: typeof detail.error === 'string' ? detail.error : null, message, detail };
}

export const qk = {
  quotations: (f: Record<string, unknown>) => ['reno', 'quotations', f] as const,
  quotation: (id: string, rev?: number) => ['reno', 'quotation', id, rev ?? 'current'] as const,
  templates: ['reno', 'templates'] as const,
  template: (id: string) => ['reno', 'template', id] as const,
  contract: (docNo: string) => ['reno', 'contract', docNo] as const,
  poFlags: (docNo: string) => ['reno', 'po-flags', docNo] as const,
  vo: (id: string) => ['reno', 'vo', id] as const,
  terms: ['reno', 'terms'] as const,
  brands: ['reno', 'brands'] as const,
  poSchedule: (poId: string) => ['reno', 'po-schedule', poId] as const,
};

export function useQuotations(f: { projectId?: number | null; status?: string | null; q?: string | null }) {
  const params = new URLSearchParams();
  if (f.projectId) params.set('projectId', String(f.projectId));
  if (f.status) params.set('status', f.status);
  if (f.q) params.set('q', f.q);
  return useQuery({ queryKey: qk.quotations(f), queryFn: () => renoGet<{ quotations: QuotationListRow[]; cutAt?: number | null }>(`/quotations?${params}`), staleTime: 15_000 });
}

const quotationRef = (rev: number | undefined): DocRefSpec<QuotationView> => ({
  detailKey: (recordId) => qk.quotation(recordId, rev),
  refKey: (quoteNo) => ['quotation-ref', quoteNo],
  fetchDetail: (ref) => renoGet<QuotationView>(`/quotations/${ref}${rev ? `?rev=${rev}` : ''}`),
  recordIdOf: (view) => view.quotation.id,
  docNumberOf: (view) => view.quotation.quoteNo,
  pagePath: (ref) => `/scm/renovation/quotations/${ref}`,
});

export function useQuotation(ref: string | undefined, rev?: number) {
  const spec = useMemo(() => quotationRef(rev), [rev]);
  return useDocByRef(spec, ref ?? null);
}

/** Reads a saved quotation into the cache its page reads, so the page opens drawn after Save as Draft instead of on
 *  "Loading quotation…" (walk W1-16). */
export function prefetchQuotation(client: QueryClient, id: string): Promise<void> {
  const spec = quotationRef(undefined);
  return client.prefetchQuery({ queryKey: spec.detailKey(id), queryFn: () => spec.fetchDetail(id), staleTime: 30_000 });
}

export function useQuotationNumberInAddress(ref: string | undefined, rev: number | undefined, view: QuotationView | undefined): void {
  const spec = useMemo(() => quotationRef(rev), [rev]);
  useDocNumberInAddress(spec, ref, view);
}

export function useTemplates() {
  return useQuery({ queryKey: qk.templates, queryFn: () => renoGet<{ templates: Array<{ id: string; name: string; brandId: number | null; description: string; printFormat: PrintFormat; active: boolean; updatedAt: string }> }>('/templates'), staleTime: 60_000 });
}

export function useTemplate(id: string | undefined) {
  return useQuery({ queryKey: qk.template(id ?? ''), queryFn: () => renoGet<TemplateView>(`/templates/${id}`), enabled: Boolean(id) });
}

export function useContract(docNo: string | undefined) {
  return useQuery({ queryKey: qk.contract(docNo ?? ''), queryFn: () => renoGet<ContractView>(`/sales-orders/${encodeURIComponent(docNo!)}`), enabled: Boolean(docNo) });
}

/** How a contract change was posted to the project's accounts, as convert / VO approve / post-contract answer it. */
export type ContractPosting = { ok?: boolean; status: string; reason?: string };

/** The warning to show when a saved change did not post (null when it posted, had nothing to post, or the contract
    predates the ledger start). */
export function contractPostingWarning(p: ContractPosting | undefined): string | null {
  if (!p || ['posted', 'already_posted', 'nothing', 'before_ledger_start'].includes(p.status)) return null;
  return `The contract was saved but not posted: ${p.reason ?? p.status}. Finance can post it again from the contract.`;
}

export type ContractPostingState =
  | { ok: true; status: 'before_ledger_start'; reason: string }
  | { ok: true; status: 'in_step' | 'under_posted'; contractSen: number; postedSen: number; uncleared?: number }
  | { ok: false; status: string; reason: string };

/** Finance only: whether the ledger carries the contract as it stands. */
export function useContractPosting(docNo: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['reno', 'contract-posting', docNo ?? ''] as const,
    queryFn: () => renoGet<ContractPostingState>(`/sales-orders/${encodeURIComponent(docNo!)}/contract-posting`),
    enabled: Boolean(docNo) && enabled,
  });
}

export function usePoFlags(docNo: string | undefined) {
  return useQuery({ queryKey: qk.poFlags(docNo ?? ''), queryFn: () => renoGet<{ flags: PoFlag[] }>(`/sales-orders/${encodeURIComponent(docNo!)}/po-flags`), enabled: Boolean(docNo) });
}

const VO_REF: DocRefSpec<VoView> = {
  detailKey: (recordId) => qk.vo(recordId),
  refKey: (voNo) => ['vo-ref', voNo],
  fetchDetail: (ref) => renoGet<VoView>(`/variation-orders/${ref}`),
  recordIdOf: (vo) => vo.id,
  docNumberOf: (vo) => vo.voNo,
  pagePath: (ref) => `/scm/renovation/variation-orders/${ref}`,
};

export function useVo(ref: string | undefined) {
  return useDocByRef(VO_REF, ref ?? null);
}

export function useVoNumberInAddress(ref: string | undefined, vo: VoView | undefined): void {
  useDocNumberInAddress(VO_REF, ref, vo);
}

export function useTerms() {
  return useQuery({ queryKey: qk.terms, queryFn: () => renoGet<{ templates: TermTemplate[] }>('/terms'), staleTime: 60_000 });
}

export function useBrands() {
  return useQuery({ queryKey: qk.brands, queryFn: () => renoGet<{ brands: BrandProfile[] }>('/brands'), staleTime: 60_000 });
}

export function usePoSchedule(poId: string | undefined) {
  return useQuery({ queryKey: qk.poSchedule(poId ?? ''), queryFn: () => renoGet<PoSchedule>(`/purchase-orders/${poId}/schedule`), enabled: Boolean(poId), retry: false });
}

export function searchProducts(q: string) {
  return renoGet<{ products: ProductPick[] }>(`/lookups/products?q=${encodeURIComponent(q)}`);
}

export function searchProjects(q: string) {
  return renoGet<{ projects: Array<{ id: number; code: string | null; name: string; stage: string; status: string; contractDocNo: string | null }> }>(`/lookups/projects?q=${encodeURIComponent(q)}`);
}

/* Renovation writes also raise documents read under other keys: a progress bill or credit note makes a sales invoice
   or credit note and a journal, a PO instalment payment makes a payment voucher, a status move changes the SO lists. A
   variation order or new terms may invoice what is paid already, so the order's payment cards are read again too. */
export const RENO_TOUCHED_KEYS = ['reno', 'renovation-so-billing', 'mfg-sales-order-detail', 'mfg-sales-orders', 'so-money', 'sales-invoices', 'sales-invoice-detail',
  'credit-notes', 'journal-entries', 'payment-vouchers', 'purchase-invoices', 'purchase-invoice-detail', 'daily-bank'];

/** A mutation that invalidates every renovation query, and the documents it raises, on success. */
export function useRenoMutation<TVars, TResult = unknown>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { for (const k of RENO_TOUCHED_KEYS) void qc.invalidateQueries({ queryKey: [k] }); },
  });
}

/** Strip read-only fields before sending a structure back. */
/** A line as printed and as every screen but the quotation form shows it: "item - remark". */
export const descriptionWithRemark = (l: Pick<DocLine, 'description' | 'remark'>): string =>
  [l.description, l.remark ?? ''].filter((text) => text.trim()).join(' - ');

export const sectionsWithRemarkInItem = (sections: DocSection[]): DocSection[] =>
  sections.map((s) => ({ ...s, lines: s.lines.map((l) => (l.remark ? { ...l, description: descriptionWithRemark(l), remark: '' } : l)) }));

export function sectionsForSave(sections: DocSection[]): unknown[] {
  return sections.map((s) => ({
    heading: s.heading, bandColor: s.bandColor, lumpSumSen: s.lumpSumSen, pageBreakBefore: s.pageBreakBefore,
    lines: s.lines.map((l) => ({
      kind: l.kind, room: l.room, itemCode: l.itemCode, description: l.description, qty: l.qty, measure: l.measure, measureUom: l.measure ? l.measureUom : null,
      uom: l.uom, unitPriceSen: l.unitPriceSen, listPriceSen: l.listPriceSen, discountBp: l.discountBp, amountOverrideSen: l.amountOverrideSen,
      isFoc: l.isFoc, supplyByOwner: l.supplyByOwner, highlight: l.highlight, supplierId: l.supplierId, unitCostSen: l.unitCostSen,
      stageCode: l.stageCode, pageBreakBefore: l.pageBreakBefore,
      processingAfterDays: l.processingAfterDays ?? null, deliveryAfterDays: l.deliveryAfterDays ?? null,
      ...(l.fromPackageId ? { fromPackageId: l.fromPackageId } : {}),
      ...(l.remark ? { remark: l.remark } : {}),
      ...(l.photoUrls?.length ? { photoUrls: l.photoUrls } : {}),
      ...(l.variants && Object.keys(l.variants).length > 0 ? { variants: l.variants } : {}),
      ...(l.voChange ? { voChange: l.voChange, omitTargetLineId: l.omitTargetLineId ?? null, omitQty: l.omitQty ?? null } : {}),
    })),
  }));
}

export function instalmentsForSave(rows: Instalment[]): unknown[] {
  return rows.map((r) => ({ seq: r.seq, label: r.label, pctBp: r.pctBp, description: r.description, stageCode: r.stageCode, trigger: r.trigger }));
}

export function instalmentsFromTermLines(lines: TermTemplate['lines']): Instalment[] {
  return lines.map((line) => ({
    seq: line.seq, label: line.label, pctBp: line.pctBp, description: line.description, stageCode: line.stageCode,
    trigger: (line.trigger as Instalment['trigger'] | null) ?? 'stage_start',
  }));
}

/** `contract`: an ordinary order on a renovation project is signed as its contract once its terms are in (22 Dec 2026). */
export function saveSoInstalments(docNo: string, rows: Instalment[]): Promise<{ soDocNo: string; instalments: Instalment[]; contract?: ContractOutcome }> {
  return renoSend(`/sales-orders/${encodeURIComponent(docNo)}/instalments`, 'PUT', { instalments: instalmentsForSave(rows) });
}

export function saveSignedPaymentTerms(docNo: string, payments: Array<{ seq: number; amountSen: number; description: string }>): Promise<unknown> {
  return renoSend(`/sales-orders/${encodeURIComponent(docNo)}/payment-terms`, 'PUT', { payments });
}

/** The status moves the contract page offers. Cancel contract from Confirmed or In progress (chew, 30 Oct 2026); the
    server holds it until the contract and its documents are posted (acc/reno-ledger cancelGate). */
export const CONTRACT_NEXT_STATUS: Record<string, Array<{ to: string; label: string; danger?: boolean }>> = {
  RENO_CONFIRMED: [{ to: 'RENO_IN_PROGRESS', label: 'Works started' }, { to: 'CANCELLED', label: 'Cancel contract', danger: true }],
  RENO_IN_PROGRESS: [{ to: 'RENO_COMPLETED', label: 'Works completed' }, { to: 'CANCELLED', label: 'Cancel contract', danger: true }],
  RENO_COMPLETED: [{ to: 'CLOSED', label: 'Close contract' }],
};

/* The words come from status-pill.ts, the one status dictionary, so a contract reads "Contract confirmed" here as it does on
   the sales order list (this map used to say "Confirmed"). */
export const STATUS_LABEL: Record<string, string> = Object.fromEntries(
  statusVocabulary('renovation').map((s) => [s, statusLabel('renovation', s)]),
);

