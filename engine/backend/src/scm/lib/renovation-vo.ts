/* Variation orders on a renovation contract: VO-<SO no>-NN, add lines and
   omit lines, printed for the customer's signature.

   Approving one applies it in the same transaction:
   - the SO's current state is frozen into so_revisions (as snapshotSo does) and
     an so_amendments row (amendment_no = VO no, status SENT, resolution
     RENOVATION_VO) with one so_amendment_lines row per change, so the engine's
     amendment history shows it like any other revision;
   - add lines become new SO rows and a contract section tagged with the VO;
   - a fully omitted line cancels its SO row (omitted_by_vo_id on the contract
     line); a partly omitted one has its quantity reduced and repriced;
   - a line cannot go below what was delivered: those goods need a delivery return first;
   - every live PO line that must shrink changes with the VO (owner, 7 Nov 2026): a draft PO on the spot; an issued PO
     through a PO amendment for someone to approve, keeping the line's own price, plus a reno_po_line_flags row
     (CANCEL, or AMEND to what that PO line keeps) that closes when it applies. What was received stays on the PO; a line
     split across POs shares the new total;
   - the header rolls up again; the next unbilled instalment then catches up the
     difference, a net negative ending as a credit note (renovation-billing.ts).

   Applying never reprices other lines (applySoAmendment would reprice the whole
   order with furniture pricing, which is why it is not used here). */

import { fillSlaDates } from './renovation-sla';
import { auditSo, refuse, todayKl, type RenoDb } from './renovation-db';
import { UUID_RE } from './doc-ref';
import { insertSections, readSections, toMoneyLine, type DocLineOut } from './renovation-doc-lines';
import { insertSoItems, mirrorRowsFor, readContractHead, recomputeSoHeader, RENO_LIVE_STATUSES } from './renovation-so';
import type { RenoActor } from './renovation-quotation';
import { RESERVED_ITEM_CODES, type NormLine, type NormSection } from './renovation-validate';
import { lineAmounts, lineCostSen, parseMeasureMilli, soMirrorRow } from '../shared/renovation-money';
import { isMeasuredUom } from './so-line-measure';
import { fmtSen } from '../shared/format';
import { canonicalizeVariants } from '../shared/so-variant-rule';
import { buildVariantSummary } from '../shared/variant-summary';
import { variantCategoryOf } from './renovation-flow-rules';
import { SPEC_LOCKED_ERROR, specLockedMessage } from './renovation-spec-lock';

export type VoStatus = 'DRAFT' | 'SENT' | 'APPROVED' | 'CANCELLED';

/** What each PO line of an SO line keeps when the line drops to `newTotal`. Lines holding receipts keep theirs first and
    never go below them; a PO line that keeps all it has needs no flag. */
export function poLineTargets(poLines: ReadonlyArray<{ id: string; qty: number; received_qty: number }>, newTotal: number): Array<{ id: string; action: 'CANCEL' | 'AMEND'; newQty: number }> {
  let left = newTotal;
  const out: Array<{ id: string; action: 'CANCEL' | 'AMEND'; newQty: number }> = [];
  for (const l of [...poLines].sort((a, b) => b.received_qty - a.received_qty)) {
    const keep = Math.min(l.qty, Math.max(l.received_qty, left));
    left = Math.max(0, left - keep);
    if (keep < l.qty) out.push({ id: l.id, action: keep === 0 ? 'CANCEL' : 'AMEND', newQty: keep });
  }
  return out;
}

/** A VO's change to one PO line. A draft has gone nowhere, so it changes here. An issued PO has gone to the supplier, so the
    change waits for approval (owner, 24 Oct 2026) on the PO's one open amendment, tied to the VO so the project's SO tab
    shows it: a later VO on the same line replaces what the first one asked. A hand-raised amendment left open answers
    'flag': the flag tells purchasing to finish that one first. Price is never touched. */
export async function changeVoPoLine(db: RenoDb, c: {
  companyId: number; poLineId: string; oldQty: number; target: { action: 'CANCEL' | 'AMEND'; newQty: number };
  po: { id: string; number: string; status: string }; source: { id: string; no: string; requestedBy: string | null };
}): Promise<'direct' | 'amendment' | 'flag'> {
  if (c.po.status === 'DRAFT') {
    if (c.target.action === 'CANCEL') await db.q(`delete from scm.purchase_order_items where id = $1`, [c.poLineId]);
    else {
      await db.q(`update scm.purchase_order_items set qty = $2, line_total_sen = greatest($2 * unit_price_sen - coalesce(discount_sen, 0), 0) where id = $1`, [c.poLineId, c.target.newQty]);
    }
    await db.q(
      `update scm.purchase_orders po set subtotal_sen = t.sum, total_sen = t.sum, updated_at = now()
         from (select coalesce(sum(line_total_sen), 0)::bigint as sum from scm.purchase_order_items where purchase_order_id = $1) t where po.id = $1`,
      [c.po.id],
    );
    return 'direct';
  }
  const [open] = await db.q<{ id: string; source_so_amendment_id: string | null }>(
    `select id, source_so_amendment_id from scm.po_amendments where po_id = $1 and status::text = 'REQUESTED' limit 1 for update`, [c.po.id],
  );
  if (open && !open.source_so_amendment_id) return 'flag';
  let amendmentId = open?.id;
  if (!amendmentId) {
    const [count] = await db.q<{ n: number }>(`select count(*)::int as n from scm.po_amendments where po_id = $1`, [c.po.id]);
    const [made] = await db.q<{ id: string }>(
      `insert into scm.po_amendments (po_id, po_number, amendment_no, status, reason, requested_by, company_id, source_so_amendment_id, source_so_amendment_no)
       values ($1, $2, $3, 'REQUESTED', $4, $5, $6, $7, $8) returning id`,
      [c.po.id, c.po.number, `${c.po.number}/A${Number(count.n) + 1}`, `Raised from ${c.source.no}. Approving changes this PO's quantities; its prices stay.`, c.source.requestedBy, c.companyId, c.source.id, c.source.no],
    );
    amendmentId = made.id;
  }
  await db.q(`delete from scm.po_amendment_lines where amendment_id = $1 and purchase_order_item_id = $2`, [amendmentId, c.poLineId]);
  await db.q(
    `insert into scm.po_amendment_lines (amendment_id, purchase_order_item_id, change_type, new_qty, old_snapshot, company_id) values ($1, $2, $3, $4, $5::text::jsonb, $6)`,
    [amendmentId, c.poLineId, c.target.action === 'CANCEL' ? 'REMOVE' : 'QTY', c.target.action === 'CANCEL' ? null : c.target.newQty, JSON.stringify({ qty: c.oldQty }), c.companyId],
  );
  return 'amendment';
}

/* The next unbilled instalment catches a VO up. Once every instalment is billed there is none, so the VO gets its own:
   as the last on the schedule it bills what is left of the contract, and 0% leaves the others' percentages alone. */
async function ensureBalanceInstalment(db: RenoDb, soDocNo: string, voNo: string, companyId: number): Promise<void> {
  await db.q(
    `insert into scm.reno_doc_instalments (company_id, so_doc_no, seq, label, pct_bp, trigger)
     select $2::bigint, $1::text, coalesce(max(i.seq), 0) + 1, $3::text, 0, 'so_confirmed'
       from scm.reno_doc_instalments i left join scm.reno_instalment_bills b on b.instalment_id = i.id
      where i.so_doc_no = $1
     having count(*) > 0 and count(*) = count(b.id)`,
    [soDocNo, companyId, `Balance of ${voNo}`],
  );
}

async function deliveredQty(db: RenoDb, soItemId: string): Promise<number> {
  const [r] = await db.q<{ n: number }>(
    `select (coalesce((select sum(di.qty) from scm.delivery_order_items di join scm.delivery_orders d on d.id = di.delivery_order_id
                        where di.so_item_id = $1 and d.status::text not in ('DRAFT', 'CANCELLED')), 0)
           - coalesce((select sum(ri.qty_returned) from scm.delivery_return_items ri join scm.delivery_returns dr on dr.id = ri.delivery_return_id
                        join scm.delivery_order_items di on di.id = ri.do_item_id
                        where di.so_item_id = $1 and dr.status::text <> 'CANCELLED'), 0))::int as n`,
    [soItemId],
  );
  return Number(r?.n ?? 0);
}

export function voNoFor(soDocNo: string, seq: number): string {
  return `VO-${soDocNo}-${String(seq).padStart(2, '0')}`;
}

/* discount_change is read through to_jsonb so a database that has not run migration 0371 yet still reads its VOs
   (as no discount change) instead of failing every VO screen; only saving a discount change needs the column. */
async function lockVo(db: RenoDb, id: string, companyId: number) {
  const [v] = await db.q(
    `select id, vo_no, so_doc_no, seq, status, title, doc_date::text as doc_date, net_sen, version, signed_name, signed_at::text as signed_at,
            approved_at::text as approved_at, amendment_id, edits, to_jsonb(reno_variation_orders) -> 'discount_change' as discount_change
       from scm.reno_variation_orders where id = $1 and company_id = $2 for update`,
    [id, companyId],
  );
  if (!v) throw refuse(404, 'vo_not_found', 'That variation order does not exist.');
  return { ...v, edits: voEditsOf(v.edits), discount_change: discountChangeOf(v.discount_change) } as { id: string; vo_no: string; so_doc_no: string; seq: number; status: VoStatus; title: string; doc_date: string; net_sen: number; version: number; signed_name: string | null; signed_at: string | null; approved_at: string | null; amendment_id: string | null; edits: VoEdits | null; discount_change: DiscountChange | null };
}

/** The contract's document discount a VO moves from and to, in sen (both 0 or more); null = the VO leaves it alone. */
export interface DiscountChange { fromSen: number; toSen: number; label: string; remark?: string }

export function discountChangeOf(raw: unknown): DiscountChange | null {
  const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!value || typeof value !== 'object') return null;
  const { fromSen, toSen, label, remark } = value as { fromSen?: unknown; toSen?: unknown; label?: unknown; remark?: unknown };
  if (typeof fromSen !== 'number' || typeof toSen !== 'number') return null;
  return { fromSen, toSen, label: typeof label === 'string' ? label : '', ...(typeof remark === 'string' ? { remark } : {}) };
}

/** What a discount change does to the contract: removing RM 100 of discount raises it by RM 100. */
export const discountNetSen = (change: DiscountChange | null): number => (change ? change.fromSen - change.toSen : 0);

export function voEditsOf(raw: unknown): VoEdits | null {
  const v: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!v || typeof v !== 'object') return null;
  const { lines, adds } = v as { lines?: unknown; adds?: unknown };
  return Array.isArray(lines) && Array.isArray(adds) ? { lines: lines as QuickLineEdit[], adds: adds as QuickLineAdd[] } : null;
}

export async function createVo(db: RenoDb, actor: RenoActor, soDocNo: string, body: { title?: string }): Promise<{ id: string; voNo: string; version: number }> {
  const head = await readContractHead(db, soDocNo, actor.companyId, true);
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(head.status)) throw refuse(409, 'contract_not_live', `A ${head.status} contract cannot take a variation order.`);
  const [m] = await db.q<{ n: number }>(`select coalesce(max(seq), 0)::int as n from scm.reno_variation_orders where so_doc_no = $1`, [soDocNo]);
  const seq = Number(m.n) + 1;
  const voNo = voNoFor(soDocNo, seq);
  const [v] = await db.q<{ id: string; version: number }>(
    `insert into scm.reno_variation_orders (company_id, vo_no, so_doc_no, seq, title, created_by, doc_date) values ($1, $2, $3, $4, $5, $6, $7::date) returning id, version`,
    [actor.companyId, voNo, soDocNo, seq, body.title ?? '', actor.name, todayKl()],
  );
  await auditSo(db, { companyId: actor.companyId, docNo: soDocNo, action: 'VO_CREATE', actorName: actor.name, note: voNo });
  return { id: v.id, voNo, version: Number(v.version) };
}

interface OmitTarget extends DocLineOut { sectionHeading: string }

async function contractTargets(db: RenoDb, soDocNo: string): Promise<Map<string, OmitTarget>> {
  const sections = await readSections(db, { kind: 'so', id: soDocNo });
  const out = new Map<string, OmitTarget>();
  for (const s of sections) {
    for (const l of s.lines) {
      if ((l.kind === 'ITEM' || l.kind === 'CHILD') && !l.omittedByVoId && !l.soItemCancelled && s.lumpSumSen === null) {
        out.set(l.id, { ...l, sectionHeading: s.heading });
      }
    }
  }
  return out;
}

/** Signed amount of an omit line: minus the part of the target it removes. */
export function omitAmountSen(target: Pick<DocLineOut, 'kind' | 'qty' | 'measureMilli' | 'measureUom' | 'uom' | 'unitPriceSen' | 'discountBp' | 'amountOverrideSen' | 'isFoc'>, omitQty: number | null): number {
  const full = lineAmounts(toMoneyLine(target)).netSen;
  if (omitQty === null || omitQty >= target.qty || target.measureMilli !== null) return -full;
  const rest = lineAmounts(toMoneyLine({ ...target, qty: target.qty - omitQty, amountOverrideSen: null })).netSen;
  return -(full - rest);
}

export async function readVo(db: RenoDb, idOrVoNo: string, companyId: number) {
  const matchColumn = UUID_RE.test(idOrVoNo) ? 'id' : 'vo_no';
  const [v] = await db.q(
    `select id, vo_no, so_doc_no, seq, status, title, doc_date::text as doc_date, net_sen, version, signed_name, signed_at::text as signed_at,
            approved_at::text as approved_at, approved_by, amendment_id, edits, to_jsonb(reno_variation_orders) -> 'discount_change' as discount_change
       from scm.reno_variation_orders where ${matchColumn} = $1 and company_id = $2`,
    [idOrVoNo, companyId],
  );
  if (!v) throw refuse(404, 'vo_not_found', 'That variation order does not exist.');
  const sections = await readSections(db, { kind: 'vo', id: v.id });
  const targets = v.status === 'APPROVED' ? new Map<string, OmitTarget>() : await contractTargets(db, v.so_doc_no);
  let addSen = 0;
  let omitSen = 0;
  for (const s of sections) {
    for (const l of s.lines) {
      if (l.voChange === 'OMIT') {
        const t = l.omitTargetLineId ? targets.get(l.omitTargetLineId) : undefined;
        const amt = t ? omitAmountSen(t, l.omitQty) : -l.netSen;
        l.netSen = amt;
        omitSen += amt;
      } else {
        addSen += l.netSen;
      }
    }
  }
  return {
    id: v.id, voNo: v.vo_no, soDocNo: v.so_doc_no, seq: Number(v.seq), status: v.status as VoStatus, title: v.title, docDate: v.doc_date,
    version: Number(v.version), signedName: v.signed_name, signedAt: v.signed_at, approvedAt: v.approved_at, approvedBy: v.approved_by,
    amendmentId: v.amendment_id, sections,
    totals: { addSen, omitSen, netSen: v.status === 'APPROVED' ? Number(v.net_sen) : addSen + omitSen + discountNetSen(discountChangeOf(v.discount_change)) },
    discountChange: discountChangeOf(v.discount_change),
    edits: voEditsOf(v.edits),
    lineSpecs: v.status === 'DRAFT' || v.status === 'SENT' ? await lineSpecsOf(db, v.so_doc_no, companyId) : {},
  };
}

/** Replace a draft VO's lines. OMIT lines are filled from the contract line they name. */
export async function saveVo(db: RenoDb, actor: RenoActor, id: string, body: { version: number; title?: string; docDate?: string; sections?: NormSection[] }, opts: { rebuild?: boolean } = {}): Promise<{ version: number; netSen: number }> {
  const v = await lockVo(db, id, actor.companyId);
  if (v.version !== body.version) throw refuse(409, 'stale_version', 'Someone else saved this variation order first. Reload to see their changes.', { version: v.version });
  if (v.status !== 'DRAFT' && !(opts.rebuild && v.status === 'SENT')) throw refuse(409, 'not_editable', 'Only a draft variation order can be edited.');
  let net = 0;
  if (body.sections) {
    const targets = await contractTargets(db, v.so_doc_no);
    const seen = new Set<string>();
    for (const s of body.sections) {
      for (const l of s.lines) {
        if (l.voChange !== 'OMIT') { net += lineAmounts(toMoneyLine(l)).netSen; continue; }
        const t = l.omitTargetLineId ? targets.get(l.omitTargetLineId) : undefined;
        if (!t) throw refuse(422, 'omit_target_invalid', `"${l.description || 'An omit line'}" names a line that is not live on the contract (or sits in a lump-sum section).`);
        if (seen.has(t.id)) throw refuse(422, 'omit_twice', `"${t.description}" is omitted twice in this variation order.`);
        seen.add(t.id);
        if (l.omitQty !== null && t.measureMilli !== null) throw refuse(422, 'omit_measured_partial', `"${t.description}" is measured: omit it whole or add a negative line.`);
        if (l.omitQty !== null && l.omitQty > t.qty) throw refuse(422, 'omit_too_many', `"${t.description}" has only ${t.qty} on the contract.`);
        Object.assign(l, {
          kind: t.kind === 'CHILD' ? 'ITEM' : t.kind, parentId: null, itemCode: t.itemCode, description: l.description || t.description, room: t.room,
          qty: l.omitQty ?? t.qty, measureMilli: t.measureMilli, measureUom: t.measureUom, uom: t.uom, unitPriceSen: t.unitPriceSen,
          discountBp: t.discountBp, amountOverrideSen: l.omitQty === null ? t.amountOverrideSen : null, isFoc: t.isFoc, supplierId: t.supplierId,
          unitCostSen: t.unitCostSen, stageCode: t.stageCode,
        });
        net += omitAmountSen(t, l.omitQty);
      }
    }
    await db.q(`delete from scm.reno_doc_sections where vo_id = $1`, [id]);
    await insertSections(db, { kind: 'vo', id }, body.sections, actor.companyId);
  } else {
    net = (await readVo(db, id, actor.companyId)).totals.netSen;
  }
  // Lines saved by hand drop the room-editor edits; approval's rebuild keeps them.
  const [r] = await db.q<{ version: number }>(
    `update scm.reno_variation_orders set title = coalesce($2, title), doc_date = coalesce($3::date, doc_date), net_sen = $4,
        edits = case when $5 then null else edits end, version = version + 1, updated_at = now() where id = $1 returning version`,
    [id, body.title ?? null, body.docDate ?? null, net, body.sections !== undefined && !opts.rebuild],
  );
  return { version: Number(r.version), netSen: net };
}

export async function setVoStatus(db: RenoDb, actor: RenoActor, id: string, to: 'DRAFT' | 'SENT' | 'CANCELLED', version: number): Promise<{ status: VoStatus; version: number }> {
  const v = await lockVo(db, id, actor.companyId);
  if (v.version !== version) throw refuse(409, 'stale_version', 'Someone else saved this variation order first. Reload to see their changes.', { version: v.version });
  const ok = (v.status === 'DRAFT' && (to === 'SENT' || to === 'CANCELLED')) || (v.status === 'SENT' && (to === 'DRAFT' || to === 'CANCELLED'));
  if (!ok) throw refuse(409, 'bad_transition', `A ${v.status.toLowerCase()} variation order cannot become ${to.toLowerCase()}.`);
  const [r] = await db.q<{ version: number }>(
    `update scm.reno_variation_orders set status = $2, cancelled_at = case when $2 = 'CANCELLED' then now() else null end, version = version + 1, updated_at = now()
      where id = $1 returning version`,
    [id, to],
  );
  await auditSo(db, { companyId: actor.companyId, docNo: v.so_doc_no, action: 'VO_STATUS', actorName: actor.name, note: `${v.vo_no}: ${v.status} -> ${to}` });
  return { status: to, version: Number(r.version) };
}

export async function applyVo(
  db: RenoDb,
  actor: RenoActor,
  id: string,
  body: { version: number; signedName?: string | null; signedAt?: string | null },
): Promise<{ soDocNo: string; netSen: number; revisedContractSen: number; flags: number; voNo: string; docDate: string; added: Array<{ voLineId: string; soItemId: string }> }> {
  const v0 = await lockVo(db, id, actor.companyId);
  const head = await readContractHead(db, v0.so_doc_no, actor.companyId, true);
  const v = await lockVo(db, id, actor.companyId);
  if (v.version !== body.version) throw refuse(409, 'stale_version', 'Someone else saved this variation order first. Reload to see their changes.', { version: v.version });
  if (v.status !== 'DRAFT' && v.status !== 'SENT') throw refuse(409, 'bad_transition', `A ${v.status.toLowerCase()} variation order cannot be approved.`);
  if (!(RENO_LIVE_STATUSES as readonly string[]).includes(head.status)) throw refuse(409, 'contract_not_live', `A ${head.status} contract cannot take a variation order.`);
  const soDocNo = v.so_doc_no;
  const voSections = await readSections(db, { kind: 'vo', id });
  const targets = await contractTargets(db, soDocNo);
  const addSections: NormSection[] = [];
  const omits: Array<{ target: OmitTarget; omitQty: number | null; amountSen: number }> = [];
  const voLineOf = new Map<string, string>();
  for (const s of voSections) {
    const adds = s.lines.filter((l) => l.voChange !== 'OMIT');
    for (const l of s.lines.filter((x) => x.voChange === 'OMIT')) {
      const t = l.omitTargetLineId ? targets.get(l.omitTargetLineId) : undefined;
      if (!t) throw refuse(409, 'omit_target_gone', `"${l.description}" is no longer live on the contract. Edit the variation order and approve again.`);
      omits.push({ target: t, omitQty: l.omitQty, amountSen: omitAmountSen(t, l.omitQty) });
    }
    if (adds.length) {
      const idMap = new Map(adds.map((l) => [l.id, crypto.randomUUID()]));
      for (const [from, to] of idMap) voLineOf.set(to, from);
      addSections.push({
        id: crypto.randomUUID(), heading: s.heading, bandColor: s.bandColor, sortOrder: s.sortOrder, lumpSumSen: null, pageBreakBefore: s.pageBreakBefore,
        lines: adds.map((l) => ({ ...l, id: idMap.get(l.id)!, parentId: l.parentId ? (idMap.get(l.parentId) ?? null) : null, voChange: 'ADD', omitTargetLineId: null, omitQty: null })),
      });
    }
  }
  const addLines = addSections.flatMap((s) => s.lines.filter((l) => l.kind === 'ITEM' || l.kind === 'CHILD'));
  const discountChange = v.discount_change;
  if (addLines.length === 0 && omits.length === 0 && !discountChange) throw refuse(422, 'empty_vo', 'This variation order adds and omits nothing.');
  if (discountChange && discountChange.fromSen !== head.header.docDiscountSen) {
    throw refuse(409, 'discount_moved', `The contract's discount is now ${fmtSen(head.header.docDiscountSen)}, not ${fmtSen(discountChange.fromSen)}. Reload and try again.`);
  }
  for (const o of omits) {
    const t = o.target;
    const after = o.omitQty === null || o.omitQty >= t.qty || t.measureMilli !== null ? 0 : t.qty - o.omitQty;
    const delivered = t.soItemId ? await deliveredQty(db, t.soItemId) : 0;
    if (after < delivered) throw refuse(409, 'below_delivered', `"${t.description}": ${delivered} delivered, so this line cannot go below that. Raise a delivery return first.`, { delivered });
  }
  const noSku = addLines.filter((l) => !l.itemCode);
  if (noSku.length) throw refuse(422, 'lines_without_sku', `${noSku.length} added line(s) have no product picked.`, { lines: noSku.map((l) => l.description) });
  if (addLines.length) {
    const codes = [...new Set(addLines.map((l) => l.itemCode!))];
    const known = await db.q<{ code: string }>(`select distinct code from scm.mfg_products where company_id = $1 and code = any(string_to_array($2, chr(31)))`, [actor.companyId, codes.join('\u001f')]);
    const missing = codes.filter((c) => !known.some((k) => k.code === c));
    if (missing.length) throw refuse(422, 'unknown_products', `Products not in the catalog: ${missing.join(', ')}.`, { codes: missing });
  }

  // 1. Freeze the order as it stands, at its current revision (snapshotSo's shape).
  await db.q(
    `insert into scm.so_revisions (so_doc_no, revision, snapshot, created_by, company_id)
     select o.doc_no, o.revision, jsonb_build_object(
              'header', to_jsonb(o),
              'lines', coalesce((select jsonb_agg(to_jsonb(i) order by i.line_no) from scm.mfg_sales_order_items i where i.doc_no = o.doc_no), '[]'::jsonb),
              'poLinks', coalesce((select jsonb_object_agg(x.so_item_id, x.ids) from (
                  select pi.so_item_id::text as so_item_id, jsonb_agg(pi.id) as ids from scm.purchase_order_items pi
                    join scm.mfg_sales_order_items i on i.id = pi.so_item_id where i.doc_no = o.doc_no group by pi.so_item_id) x), '{}'::jsonb)),
            $2, o.company_id
       from scm.mfg_sales_orders o where o.doc_no = $1
     on conflict do nothing`,
    [soDocNo, actor.staffId],
  );
  const [requester] = actor.userId != null ? await db.q<{ id: string }>(`select id from scm.staff where user_id = $1`, [actor.userId]) : [];
  const [amd] = await db.q<{ id: string }>(
    `insert into scm.so_amendments (so_doc_no, amendment_no, status, reason, requested_by, so_approved_by, so_approved_at, sent_at, resolution, company_id)
     values ($1, $2, 'SENT', $3, $4, $4, now(), now(), 'RENOVATION_VO', $5) returning id`,
    [soDocNo, v.vo_no, v.title || `Variation order ${v.vo_no}`, requester?.id ?? actor.staffId, actor.companyId],
  );
  await db.q(`update scm.so_revisions set amendment_id = $3 where so_doc_no = $1 and revision = $2 and amendment_id is null`, [soDocNo, head.revision, amd.id]);

  // 2. Added lines.
  const [mx] = await db.q<{ n: number }>(`select coalesce(max(line_no), 0)::int as n from scm.mfg_sales_order_items where doc_no = $1`, [soDocNo]);
  const rows = mirrorRowsFor(addSections, () => undefined, Number(mx.n) + 1);
  await insertSoItems(db, soDocNo, rows, { companyId: actor.companyId, debtorName: head.debtorName, lineDate: todayKl() });
  const [so] = await db.q<{ n: number }>(`select coalesce(max(sort_order), 0)::int as n from scm.reno_doc_sections where so_doc_no = $1`, [soDocNo]);
  await insertSections(db, { kind: 'so', id: soDocNo }, addSections, actor.companyId, { voId: id, sortOffset: Number(so.n) });
  // Lines a VO adds from a package template get their SLA dates when the project is already started.
  const [proj] = await db.q<{ project_id: number | null }>(`select project_id from scm.mfg_sales_orders where doc_no = $1`, [soDocNo]);
  await fillSlaDates(db, proj?.project_id == null ? null : Number(proj.project_id));
  for (const r of rows) {
    await db.q(
      `insert into scm.so_amendment_lines (amendment_id, sales_order_item_id, change_type, new_item_code, new_qty, new_unit_price_sen, new_discount_sen, company_id)
       values ($1, $2, 'ADD', $3, $4, $5, $6, $7)`,
      [amd.id, r.id, r.item_code, r.qty, r.unit_price_sen, r.discount_sen, actor.companyId],
    );
  }

  // 3. Omitted lines, and the PO lines that bought them.
  let flags = 0;
  for (const o of omits) {
    const t = o.target;
    const full = o.omitQty === null || o.omitQty >= t.qty || t.measureMilli !== null;
    const [old] = await db.q(`select to_jsonb(i) as snap, i.qty from scm.mfg_sales_order_items i where i.id = $1 for update`, [t.soItemId]);
    if (full) {
      await db.q(`update scm.mfg_sales_order_items set cancelled = true where id = $1`, [t.soItemId]);
      await db.q(`update scm.reno_doc_lines set omitted_by_vo_id = $2, updated_at = now() where id = $1`, [t.id, id]);
      await db.q(
        `insert into scm.so_amendment_lines (amendment_id, sales_order_item_id, change_type, old_snapshot, company_id) values ($1, $2, 'REMOVE', $3::text::jsonb, $4)`,
        [amd.id, t.soItemId, JSON.stringify(old?.snap ?? null), actor.companyId],
      );
    } else {
      const newQty = t.qty - o.omitQty!;
      const reduced = { ...t, qty: newQty, amountOverrideSen: null };
      const m = soMirrorRow(toMoneyLine(reduced));
      const cost = lineCostSen(reduced);
      await db.q(
        `update scm.mfg_sales_order_items set qty = $2, unit_price_sen = $3, discount_sen = $4, total_sen = $5::int, total_inc_sen = $5::int, balance_sen = $5::int,
            line_cost_sen = $6::int, line_margin_sen = $5::int - $6::int where id = $1`,
        [t.soItemId, m.qty, m.unit_price_sen, m.discount_sen, m.total_sen, cost],
      );
      await db.q(`update scm.reno_doc_lines set qty = $2, amount_override_sen = null, updated_at = now() where id = $1`, [t.id, newQty]);
      await db.q(
        `insert into scm.so_amendment_lines (amendment_id, sales_order_item_id, change_type, new_qty, new_unit_price_sen, new_discount_sen, old_snapshot, company_id)
         values ($1, $2, 'MODIFY', $3, $4, $5, $6::text::jsonb, $7)`,
        [amd.id, t.soItemId, m.qty, m.unit_price_sen, m.discount_sen, JSON.stringify(old?.snap ?? null), actor.companyId],
      );
    }
    const poLines = await db.q<{ id: string; qty: number; received_qty: number; po_id: string; po_number: string; po_status: string }>(
      `select pi.id, pi.qty, coalesce(pi.received_qty, 0)::int as received_qty, po.id as po_id, po.po_number, po.status::text as po_status
         from scm.purchase_order_items pi join scm.purchase_orders po on po.id = pi.purchase_order_id
        where pi.so_item_id = $1 and po.status::text <> 'CANCELLED'`,
      [t.soItemId],
    );
    for (const pl of poLineTargets(poLines.map((l) => ({ id: l.id, qty: Number(l.qty), received_qty: Number(l.received_qty) })), full ? 0 : t.qty - o.omitQty!)) {
      const line = poLines.find((l) => l.id === pl.id)!;
      const how = await changeVoPoLine(db, { companyId: actor.companyId, poLineId: pl.id, oldQty: Number(line.qty), target: pl, po: { id: line.po_id, number: line.po_number, status: line.po_status },
        source: { id: amd.id, no: v.vo_no, requestedBy: requester?.id ?? actor.staffId } });
      if (how === 'direct') continue;
      await db.q(
        `insert into scm.reno_po_line_flags (company_id, purchase_order_item_id, so_item_id, vo_id, action, new_qty, note)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [actor.companyId, pl.id, t.soItemId, id, pl.action, pl.newQty,
          `${v.vo_no} omits ${full ? 'all of' : `${o.omitQty} of`} "${t.description}"`],
      );
      flags += 1;
    }
  }

  if (discountChange) {
    await applyDiscountChange(db, {
      soDocNo, amendmentId: amd.id, companyId: actor.companyId, debtorName: head.debtorName, discountSoItemId: head.discountSoItemId, change: discountChange,
    });
  }

  // 4. Roll up, stamp the revision, close the VO.
  const before = await db.q<{ total: number }>(`select local_total_sen as total from scm.mfg_sales_orders where doc_no = $1`, [soDocNo]);
  const revised = await recomputeSoHeader(db, soDocNo);
  const net = revised - Number(before[0]?.total ?? 0);
  if (net !== 0) await ensureBalanceInstalment(db, soDocNo, v.vo_no, actor.companyId);
  await db.q(`update scm.mfg_sales_orders set revision = revision + 1 where doc_no = $1`, [soDocNo]);
  await db.q(`update scm.reno_so_contracts set last_amended = $2::date, version = version + 1, updated_at = now() where so_doc_no = $1`, [soDocNo, todayKl()]);
  await db.q(
    `update scm.reno_variation_orders set status = 'APPROVED', net_sen = $2, amendment_id = $3, signed_name = coalesce($4, signed_name),
        signed_at = coalesce($5::timestamptz, signed_at, now()), approved_at = now(), approved_by = $6, version = version + 1, updated_at = now()
      where id = $1`,
    [id, net, amd.id, body.signedName ?? null, body.signedAt ?? null, actor.name],
  );
  await auditSo(db, {
    companyId: actor.companyId, docNo: soDocNo, action: 'VO_APPLY', actorName: actor.name,
    note: `${v.vo_no} approved: ${rows.length} line(s) added, ${omits.length} omitted`
      + `${discountChange ? `, discount ${fmtSen(discountChange.fromSen)} -> ${fmtSen(discountChange.toSen)}` : ''}, net ${fmtSen(net)}${flags ? `, ${flags} PO line(s) flagged` : ''}`,
  });
  const added = addSections.flatMap((s) => s.lines).filter((l) => l.soItemId).map((l) => ({ voLineId: voLineOf.get(l.id)!, soItemId: l.soItemId! }));
  return { soDocNo, netSen: net, revisedContractSen: revised, flags, voNo: v.vo_no, docDate: v.doc_date, added };
}

/* The document discount is one negative RENO-DISCOUNT row on the SO (renovation-so.ts convertQuotationToSo), not a
   contract line: it is removed by cancelling that row, changed by repricing it, and brought back as a new row. */
async function applyDiscountChange(db: RenoDb, c: {
  soDocNo: string; amendmentId: string; companyId: number; debtorName: string; discountSoItemId: string | null; change: DiscountChange;
}): Promise<void> {
  const discountRowSen = -c.change.toSen;
  const liveRow = c.discountSoItemId
    ? (await db.q<{ snap: unknown }>(
      `select to_jsonb(i) as snap from scm.mfg_sales_order_items i where i.id = $1 and not coalesce(i.cancelled, false) for update`, [c.discountSoItemId])).at(0)
    : undefined;
  let discountItemId = liveRow ? c.discountSoItemId : null;
  const oldSnapshot = JSON.stringify(liveRow?.snap ?? null);
  if (discountItemId && c.change.toSen === 0) {
    await db.q(`update scm.mfg_sales_order_items set cancelled = true where id = $1`, [discountItemId]);
    await db.q(
      `insert into scm.so_amendment_lines (amendment_id, sales_order_item_id, change_type, old_snapshot, company_id) values ($1, $2, 'REMOVE', $3::text::jsonb, $4)`,
      [c.amendmentId, discountItemId, oldSnapshot, c.companyId],
    );
  } else if (discountItemId) {
    await db.q(
      `update scm.mfg_sales_order_items set qty = 1, unit_price_sen = $2, discount_sen = 0, total_sen = $2, total_inc_sen = $2, balance_sen = $2,
          line_cost_sen = 0, line_margin_sen = $2,
          remark = nullif(coalesce($3::text, remark), '') where id = $1`,
      [discountItemId, discountRowSen, c.change.remark ?? null],
    );
    await db.q(
      `insert into scm.so_amendment_lines (amendment_id, sales_order_item_id, change_type, new_qty, new_unit_price_sen, new_discount_sen, old_snapshot, company_id)
       values ($1, $2, 'MODIFY', 1, $3, 0, $4::text::jsonb, $5)`,
      [c.amendmentId, discountItemId, discountRowSen, oldSnapshot, c.companyId],
    );
  } else if (c.change.toSen > 0) {
    const [lastLine] = await db.q<{ n: number }>(`select coalesce(max(line_no), 0)::int as n from scm.mfg_sales_order_items where doc_no = $1`, [c.soDocNo]);
    discountItemId = crypto.randomUUID();
    await insertSoItems(db, c.soDocNo, [{
      id: discountItemId, line_no: Number(lastLine.n) + 1, item_code: 'RENO-DISCOUNT', description: c.change.label || 'Discount', description2: null,
      uom: 'LOT', location: '', qty: 1, unit_price_sen: discountRowSen, discount_sen: 0, total_sen: discountRowSen, unit_cost_sen: 0, line_cost_sen: 0, remark: c.change.remark,
    }], { companyId: c.companyId, debtorName: c.debtorName, lineDate: todayKl() });
    await db.q(
      `insert into scm.so_amendment_lines (amendment_id, sales_order_item_id, change_type, new_item_code, new_qty, new_unit_price_sen, new_discount_sen, company_id)
       values ($1, $2, 'ADD', 'RENO-DISCOUNT', 1, $3, 0, $4)`,
      [c.amendmentId, discountItemId, discountRowSen, c.companyId],
    );
  }
  await db.q(
    `update scm.reno_so_contracts set doc_discount_sen = $2, discount_so_item_id = $3, updated_at = now() where so_doc_no = $1`,
    [c.soDocNo, c.change.toSen, discountItemId],
  );
}

/** The discount a quick VO asks for: a new amount sent as `discountSen`, or the discount row's bin. Undefined when the
    discount is not touched. A price edited on the row itself is refused: older clients send prices floored at 0, which
    would read as "no discount". */
export function requestedDiscountSen(discountSoItemId: string | null, edits: readonly QuickLineEdit[], discountSen: number | undefined): number | undefined {
  const rowEdit = discountSoItemId ? edits.find((e) => e.soItemId === discountSoItemId) : undefined;
  if (rowEdit && !rowEdit.remove && discountSen === undefined) {
    throw refuse(422, 'discount_row_edit', 'Update the app to change the discount amount, or use the bin to remove it.');
  }
  if (discountSen !== undefined) return discountSen;
  return rowEdit?.remove ? 0 : undefined;
}

/** One line's edit from the SO page or the project PO tab. Absent = unchanged. `remove` omits the line whole;
    variants and remark apply to the line that replaces it when the SKU changes. Variants sent with the same SKU are a
    re-specification (owner, 2 Nov 2026: a line a PO already buys changes its options by VO): the line is omitted and
    added again, in the same room, carrying the new options, so its PO line is flagged CANCEL and the new one is
    ordered as it now is. */
/* `measure` (owner, 2 Dec 2026): a size like 20.5 FT makes the line one measured piece; null turns a measured line back
   into a count; absent leaves it as it is. */
export interface QuickLineEdit { soItemId: string; qty?: number; measure?: number | null; itemCode?: string; unitPriceSen?: number; remove?: boolean; variants?: Record<string, unknown>; remark?: string; label?: string }
/** A line added on the SO page, in a room. */
export interface QuickLineAdd { room: string; itemCode: string; qty: number; measure?: number | null; unitPriceSen: number; variants?: Record<string, unknown>; remark?: string; fromPackageId?: string | null; label?: string }

type QuickProduct = { name: string; costSen: number; supplierId: string | null; uom: string | null; group?: string };

/** The VO lines an edited contract line becomes (owner, 2 Nov 2026: qty and SKU change in place, the VO is raised for
    you). A VO only adds or omits, so:
    - fewer of the same thing: omit the difference (the line stays; its PO line is flagged AMEND);
    - more of the same thing on a line a PO already buys: add the difference as its own line, so the PO line stands
      and the extra is ordered on its own;
    - anything else (more with no PO yet, another SKU, another price, a measured line): omit the line whole and add
      it again as it now is, in the same room. */
export function quickVoLines(t: DocLineOut, e: QuickLineEdit, onPo: boolean, product: QuickProduct | null): { omit: NormLine | null; add: NormLine | null; sameSku: boolean } | null {
  const code = e.itemCode?.trim() || t.itemCode;
  const qty = e.qty ?? t.qty;
  const price = e.unitPriceSen ?? t.unitPriceSen;
  const { measure: _m, baseSen: _b, netSen: _n, overridden: _o, voId: _v, omittedByVoId: _x, soItemCancelled: _c, ...line } = t;
  const base: NormLine = { ...line, parentId: null, kind: t.kind === 'CHILD' ? 'ITEM' : t.kind, soItemId: null };
  const omit = (n: number | null): NormLine => ({ ...base, id: crypto.randomUUID(), voChange: 'OMIT', omitTargetLineId: t.id, omitQty: n });
  if (e.remove) return { omit: omit(null), add: null, sameSku: true };
  const sameSku = code === t.itemCode;
  const respec = sameSku && e.variants !== undefined;
  /* The size asked for: undefined = keep the line's, null = a count again, else the new size in thousandths. */
  const wantMilli = e.measure === undefined ? undefined : e.measure === null ? null : parseMeasureMilli(String(e.measure));
  const measureMoved = wantMilli !== undefined && wantMilli !== t.measureMilli;
  if (!respec && sameSku && qty === t.qty && price === t.unitPriceSen && !measureMoved) return null;
  const milli = wantMilli === undefined ? t.measureMilli : wantMilli;
  const sizeUom = (t.measureUom ?? (sameSku || !product ? base.uom : product.uom ?? base.uom) ?? 'FT').toUpperCase();
  const add = (n: number): NormLine => ({
    ...base, id: crypto.randomUUID(), voChange: 'ADD', omitTargetLineId: null, omitQty: null, amountOverrideSen: null, qty: milli !== null ? 1 : n, unitPriceSen: price,
    ...(sameSku || !product ? {} : { itemCode: code, description: product.name, unitCostSen: product.costSen, supplierId: product.supplierId, uom: product.uom ?? base.uom, stageCode: null }),
    ...(milli !== null ? { measureMilli: milli, measureUom: sizeUom } : { measureMilli: null, measureUom: null }),
  });
  if (sameSku && !respec && price === t.unitPriceSen && t.measureMilli === null && !measureMoved) {
    if (qty < t.qty) return { omit: omit(t.qty - qty), add: null, sameSku };
    if (onPo) return { omit: null, add: add(qty - t.qty), sameSku };
  }
  return { omit: omit(null), add: add(qty), sameSku };
}

// Rebuilt into add and omit lines on every save and again at approval, so the PO split follows that day's POs.
export interface VoEdits { lines: QuickLineEdit[]; adds: QuickLineAdd[] }

export interface EditBuild { sections: NormSection[]; carries: QuickAdd[]; groups: Map<string, string> }

export async function buildEditSections(db: RenoDb, actor: RenoActor, soDocNo: string, edits: QuickLineEdit[], newLines: QuickLineAdd[]): Promise<EditBuild> {
  const seenEdit = new Set<string>();
  for (const e of edits) {
    if (seenEdit.has(e.soItemId)) throw refuse(422, 'edit_twice', 'A contract line is changed twice in this variation order.');
    seenEdit.add(e.soItemId);
  }
  const targets = await contractTargets(db, soDocNo);
  const bySoItem = new Map([...targets.values()].filter((t) => t.soItemId).map((t) => [t.soItemId!, t]));
  /* A same-SKU re-specification needs its own product's group, to canonicalize and print the new options. */
  const editCode = (e: QuickLineEdit): string | undefined => e.itemCode?.trim() || (e.variants !== undefined ? bySoItem.get(e.soItemId)?.itemCode ?? undefined : undefined);
  const codes = [...new Set([...edits.map(editCode), ...newLines.map((a) => a.itemCode.trim())].filter((c): c is string => !!c))];
  const pickedReservedCodes = [...edits.map((e) => e.itemCode?.trim()), ...newLines.map((a) => a.itemCode.trim())]
    .filter((code): code is string => !!code && (RESERVED_ITEM_CODES as readonly string[]).includes(code));
  if (pickedReservedCodes.length) {
    throw refuse(422, 'reserved_item_code', `${[...new Set(pickedReservedCodes)].join(', ')} is written by the system and cannot be picked. Change the discount in the Discount box.`);
  }
  const products = new Map<string, QuickProduct>();
  if (codes.length) {
    const rows = await db.q(
      `select p.code, p.name, to_jsonb(p) ->> 'uom' as uom, p.category::text as category, to_jsonb(p) ->> 'sub_category' as sub_category, coalesce(b.unit_price_sen, p.cost_price_sen, 0)::int as cost_sen, b.supplier_id
         from scm.mfg_products p
         left join lateral (select supplier_id, unit_price_sen from scm.supplier_material_bindings smb
                             where smb.item_code = p.code and smb.company_id = p.company_id
                             order by smb.is_main_supplier desc, smb.is_cost_anchor desc, smb.created_at limit 1) b on true
        where p.company_id = $1 and p.code = any(string_to_array($2, chr(31)))`,
      [actor.companyId, codes.join('\u001f')],
    );
    for (const r of rows) {
      products.set(r.code, { name: r.name, costSen: Number(r.cost_sen), supplierId: r.supplier_id ?? null, uom: r.uom ?? null, group: (variantCategoryOf(r.category, r.sub_category) ?? '').toLowerCase() });
    }
    const missing = codes.filter((c) => !products.has(c));
    if (missing.length) throw refuse(422, 'unknown_products', `Products not in the catalog: ${missing.join(', ')}.`, { codes: missing });
  }
  const sections = new Map<string, NormSection>();
  const adds: QuickAdd[] = [];
  const put = (heading: string, l: NormLine) => {
    const s = sections.get(heading) ?? { id: crypto.randomUUID(), heading, bandColor: null, sortOrder: sections.size + 1, lumpSumSen: null, pageBreakBefore: false, lines: [] };
    s.lines.push({ ...l, sortOrder: s.lines.length + 1 });
    sections.set(heading, s);
  };
  for (const e of edits) {
    const t = bySoItem.get(e.soItemId);
    if (!t) throw refuse(422, 'line_not_editable', 'One of the lines is no longer live on the contract (or sits in a lump-sum section). Reload and try again.');
    if (e.qty !== undefined && (!Number.isInteger(e.qty) || e.qty < 1)) throw refuse(422, 'bad_qty', `"${t.description}": qty must be a whole number, 1 or more.`);
    if (e.measure != null) {
      const sized = parseMeasureMilli(String(e.measure));
      const editCode = e.itemCode?.trim();
      const unit = t.measureUom ?? (editCode && editCode !== t.itemCode ? products.get(editCode)?.uom : null) ?? t.uom;
      if (sized === null || !Number.isFinite(sized) || sized <= 0) throw refuse(422, 'bad_measure', `"${t.description}": the size must be a positive number with up to 3 decimals.`);
      if (!isMeasuredUom(unit)) throw refuse(422, 'bad_measure', `"${t.description}" is counted in ${unit ?? 'pieces'}, so its quantity must be a whole number.`);
    }
    if (e.unitPriceSen !== undefined && (!Number.isInteger(e.unitPriceSen) || e.unitPriceSen < 0)) throw refuse(422, 'bad_price', `"${t.description}": the price cannot be negative.`);
    const po = await db.q(
      `select po.po_number, pi.received_qty from scm.purchase_order_items pi join scm.purchase_orders po on po.id = pi.purchase_order_id
        where pi.so_item_id = $1 and po.status::text <> 'CANCELLED'`,
      [t.soItemId],
    );
    const code = e.itemCode?.trim();
    const received = po.find((r) => Number(r.received_qty) > 0);
    if (received && (e.variants !== undefined || (code && code !== t.itemCode) || (e.unitPriceSen !== undefined && e.unitPriceSen !== t.unitPriceSen))) throw refuse(409, SPEC_LOCKED_ERROR, specLockedMessage(t.itemCode ?? t.description, received.po_number));
    const out = quickVoLines(t, e, po.length > 0, code ? products.get(code) ?? null : null);
    if (!out) continue;
    if (out.omit) put(t.sectionHeading, out.omit);
    if (out.add) {
      put(t.sectionHeading, out.add);
      adds.push({ lineId: out.add.id, fromSoItemId: t.soItemId!, sameSku: out.sameSku, respec: out.sameSku && e.variants !== undefined, itemCode: out.add.itemCode!, variants: e.variants, remark: e.remark });
    }
  }
  for (const a of newLines) {
    const prod = products.get(a.itemCode.trim())!;
    const room = a.room.trim();
    /* A size like 20.5 FT: one measured piece, in the SKU's own unit, which must measure length or area. */
    const addMilli = a.measure != null ? parseMeasureMilli(String(a.measure)) : null;
    if (a.measure != null && (addMilli === null || !Number.isFinite(addMilli) || addMilli <= 0)) throw refuse(422, 'bad_measure', `"${prod.name}": the size must be a positive number with up to 3 decimals.`);
    if (addMilli !== null && !isMeasuredUom(prod.uom)) throw refuse(422, 'bad_measure', `"${prod.name}" is counted in ${prod.uom ?? 'pieces'}, so its quantity must be a whole number.`);
    const line: NormLine = {
      id: crypto.randomUUID(), parentId: null, kind: 'ITEM', sortOrder: 0, room, itemCode: a.itemCode.trim(), description: prod.name, qty: addMilli !== null ? 1 : a.qty,
      measureMilli: addMilli, measureUom: addMilli !== null ? String(prod.uom).toUpperCase() : null, uom: prod.uom, unitPriceSen: a.unitPriceSen, listPriceSen: null, discountBp: 0, amountOverrideSen: null,
      isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: prod.supplierId, unitCostSen: prod.costSen, stageCode: null, processingAfterDays: null, deliveryAfterDays: null,
      pageBreakBefore: false, voChange: 'ADD', omitTargetLineId: null, omitQty: null, fromPackageId: a.fromPackageId ?? null,
    };
    put(room || 'Additional works', line);
    adds.push({ lineId: line.id, fromSoItemId: null, sameSku: false, respec: false, itemCode: line.itemCode!, variants: a.variants, remark: a.remark, room });
  }
  return { sections: [...sections.values()], carries: adds, groups: new Map([...products].map(([code, p]) => [code, p.group ?? ''])) };
}

async function carryAll(db: RenoDb, out: Awaited<ReturnType<typeof applyVo>>, b: EditBuild): Promise<void> {
  for (const a of b.carries) {
    const to = out.added.find((x) => x.voLineId === a.lineId)?.soItemId;
    if (to) await carryToAddedLine(db, a, to, b.groups.get(a.itemCode) ?? '');
  }
}

/** Edit contract lines in place: raise one VO for every change, approve it, and carry each replaced line's options,
    remark and dates onto the line that replaces it. */
export async function quickVo(
  db: RenoDb, actor: RenoActor, soDocNo: string, edits: QuickLineEdit[], newLines: QuickLineAdd[], title: string, discountSen?: number, discountRemark?: string,
): Promise<Awaited<ReturnType<typeof applyVo>> & { newLineIds: Array<string | null> }> {
  const head = await readContractHead(db, soDocNo, actor.companyId);
  const wantedDiscountSen = requestedDiscountSen(head.discountSoItemId, edits, discountSen);
  const lineEdits = edits.filter((e) => e.soItemId !== head.discountSoItemId);
  const discountChange: DiscountChange | null = wantedDiscountSen === undefined || wantedDiscountSen === head.header.docDiscountSen ? null
    : { fromSen: head.header.docDiscountSen, toSen: wantedDiscountSen, label: head.header.docDiscountLabel || 'Discount', ...(discountRemark === undefined ? {} : { remark: discountRemark.trim() }) };
  const b = await buildEditSections(db, actor, soDocNo, lineEdits, newLines);
  if (b.sections.length === 0 && !discountChange) throw refuse(422, 'nothing_changed', 'Nothing on the contract changed.');
  const vo = await createVo(db, actor, soDocNo, { title });
  const saved = await saveVo(db, actor, vo.id, { version: 1, sections: b.sections });
  if (discountChange) await db.q(`update scm.reno_variation_orders set discount_change = $2::text::jsonb where id = $1`, [vo.id, JSON.stringify(discountChange)]);
  const out = await applyVo(db, actor, vo.id, { version: saved.version });
  await carryAll(db, out, b);
  const newLineIds = b.carries.filter((carry) => carry.fromSoItemId === null)
    .map((carry) => out.added.find((added) => added.voLineId === carry.lineId)?.soItemId ?? null);
  return { ...out, newLineIds };
}

/** A new VO saved with its first edits in one go, so a VO opened and left never exists. */
export async function createVoWithEdits(db: RenoDb, actor: RenoActor, soDocNo: string, body: { title?: string; docDate?: string; edits?: VoEdits }): Promise<{ id: string; voNo: string; version: number }> {
  const created = await createVo(db, actor, soDocNo, { title: body.title });
  if (!body.edits) return created;
  const saved = await saveVoEdits(db, actor, created.id, { version: created.version, title: body.title, docDate: body.docDate, edits: body.edits });
  return { ...created, version: saved.version };
}

export async function saveVoEdits(db: RenoDb, actor: RenoActor, id: string, body: { version: number; title?: string; docDate?: string; edits: VoEdits }): Promise<{ version: number; netSen: number }> {
  const v = await lockVo(db, id, actor.companyId);
  const b = await buildEditSections(db, actor, v.so_doc_no, body.edits.lines, body.edits.adds);
  const saved = await saveVo(db, actor, id, { version: body.version, title: body.title, docDate: body.docDate, sections: b.sections });
  await db.q(`update scm.reno_variation_orders set edits = $2::text::jsonb where id = $1`, [id, JSON.stringify(body.edits)]);
  return saved;
}

export async function approveVo(db: RenoDb, actor: RenoActor, id: string, body: { version: number; signedName?: string | null; signedAt?: string | null }): Promise<Awaited<ReturnType<typeof applyVo>>> {
  const v = await lockVo(db, id, actor.companyId);
  if (!v.edits || (v.status !== 'DRAFT' && v.status !== 'SENT')) return applyVo(db, actor, id, body);
  if (v.version !== body.version) throw refuse(409, 'stale_version', 'Someone else saved this variation order first. Reload to see their changes.', { version: v.version });
  const b = await buildEditSections(db, actor, v.so_doc_no, v.edits.lines, v.edits.adds);
  const saved = await saveVo(db, actor, id, { version: v.version, sections: b.sections }, { rebuild: true });
  /* What the customer signed must be what applies: a sent VO whose total moved since (POs raised or cancelled, catalog
     changes) goes back to the draft to be saved and printed again. */
  if (v.status === 'SENT' && saved.netSen !== Number(v.net_sen)) {
    throw refuse(409, 'vo_changed_since_sent', `This VO now comes to ${fmtSen(saved.netSen)}, not the ${fmtSen(Number(v.net_sen))} that was sent. Press Back to draft, save, and print it again.`);
  }
  if (b.sections.length === 0) {
    throw refuse(422, 'remarks_only', 'This VO only changes remarks. A VO needs a qty, price, product or option change; a remark alone is changed on the SO tab.');
  }
  const out = await applyVo(db, actor, id, { ...body, version: saved.version });
  await carryAll(db, out, b);
  await applyRemarks(db, out, b, v.edits.lines);
  return out;
}

async function applyRemarks(db: RenoDb, out: Awaited<ReturnType<typeof applyVo>>, b: EditBuild, edits: QuickLineEdit[]): Promise<void> {
  for (const edit of edits) {
    if (edit.remark === undefined || edit.remove) continue;
    const carry = b.carries.find((c) => c.fromSoItemId === edit.soItemId);
    // A line omitted and added again takes the remark on its replacement; a qty drop keeps the line itself.
    const replacedBy = carry ? out.added.find((x) => x.voLineId === carry.lineId)?.soItemId : undefined;
    await db.q(
      `update scm.mfg_sales_order_items set remark = nullif($2, '') where id = $1 and not coalesce(cancelled, false)`,
      [replacedBy ?? edit.soItemId, edit.remark.trim().slice(0, 500)],
    );
  }
}

export interface LineSpec { variants: Record<string, unknown>; remark: string | null; optionsText: string | null; group: string }

async function lineSpecsOf(db: RenoDb, soDocNo: string, companyId: number): Promise<Record<string, LineSpec>> {
  const rows = await db.q<{ id: string; variants: unknown; remark: string | null; description2: string | null; category: string | null; sub_category: string | null }>(
    `select i.id::text as id, i.variants, i.remark, i.description2, p.category, p.sub_category
       from scm.mfg_sales_order_items i
       left join lateral (select pr.category::text as category, to_jsonb(pr) ->> 'sub_category' as sub_category from scm.mfg_products pr
                           where pr.code = i.item_code and pr.company_id = $2 order by (pr.status::text = 'ACTIVE') desc limit 1) p on true
      where i.doc_no = $1 and not coalesce(i.cancelled, false)`,
    [soDocNo, companyId],
  );
  const parsed = (raw: unknown): Record<string, unknown> => {
    const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
  };
  return Object.fromEntries(rows.map((r) => [r.id, {
    variants: parsed(r.variants), remark: r.remark, optionsText: r.description2,
    group: (variantCategoryOf(r.category, r.sub_category) ?? '').toLowerCase(),
  }]));
}

/** What a VO-added line of quickVo takes on: a line added for a re-specification (same SKU, new options) gets the
    options as given, the remark given else the replaced line's, and the new options' summary as description2; a line of another SKU gets the
    options and remark sent with it; a plain same-SKU replacement copies the old line's. Every replacement keeps the
    replaced line's dates. */
export interface QuickAdd { lineId: string; fromSoItemId: string | null; sameSku: boolean; respec: boolean; itemCode: string; variants?: Record<string, unknown>; remark?: string; room?: string }

export async function carryToAddedLine(db: RenoDb, a: QuickAdd, to: string, group: string): Promise<void> {
  if (a.respec || (!a.sameSku && (a.variants || a.remark))) {
    const raw = { ...(a.variants ?? {}) };
    delete raw.remark;
    const variants = canonicalizeVariants(group, raw);
    const summary = buildVariantSummary(group, variants) || null;
    if (a.respec) {
      await db.q(
        `update scm.mfg_sales_order_items n set variants = $2::text::jsonb, description2 = $3,
            remark = case when $4::text is null then o.remark else nullif($4, '') end
           from scm.mfg_sales_order_items o where n.id = $1 and o.id = $5`,
        [to, JSON.stringify(variants), summary, a.remark === undefined ? null : a.remark.trim().slice(0, 500), a.fromSoItemId],
      );
    } else {
      await db.q(
        `update scm.mfg_sales_order_items set variants = $2::text::jsonb, description2 = coalesce($3, description2), remark = nullif($4, '') where id = $1`,
        [to, JSON.stringify(variants), summary, (a.remark ?? '').trim().slice(0, 500)],
      );
    }
  }
  if (!a.fromSoItemId) {
    /* The VO section carries the room's heading only: without this the line printed under Other items, out of the
       room it was added to (live run, 4 Nov 2026). */
    if (a.room) await db.q(`update scm.mfg_sales_order_items set room = $2 where id = $1`, [to, a.room]);
    return;
  }
  /* The replacement stands in the same room: the VO section carries the room's heading, but the SO line's own room
     (migration 0112, what the PO tab groups and prints by) was left empty on every replaced line. */
  await db.q(
    `update scm.mfg_sales_order_items n set room = coalesce(nullif(trim(n.room), ''), o.room), location = coalesce(nullif(trim(n.location), ''), o.location)
       from scm.mfg_sales_order_items o where n.id = $1 and o.id = $2`,
    [to, a.fromSoItemId],
  );
  if (a.sameSku && !a.respec) {
    await db.q(
      `update scm.mfg_sales_order_items n set variants = o.variants, description2 = coalesce(o.description2, n.description2), remark = o.remark
         from scm.mfg_sales_order_items o where n.id = $1 and o.id = $2`,
      [to, a.fromSoItemId],
    );
  }
  await db.q(
    `insert into scm.reno_beta_line_plans (so_item_id, company_id, order_on, deliver_on, no_po, updated_by, updated_at, from_sla)
     select $1, company_id, order_on, deliver_on, case when $3 then no_po end, updated_by, now(), from_sla from scm.reno_beta_line_plans where so_item_id = $2
     on conflict (so_item_id) do nothing`,
    [to, a.fromSoItemId, a.sameSku],
  );
}

export async function listPoFlags(db: RenoDb, soDocNo: string) {
  const rows = await db.q(
    `select f.id, f.action, f.new_qty, f.status, f.note, f.created_at::text as created_at, f.resolved_at::text as resolved_at, v.vo_no,
            po.po_number, po.id as purchase_order_id, pi.item_code, pi.qty
       from scm.reno_po_line_flags f
       left join scm.reno_variation_orders v on v.id = f.vo_id
       left join scm.mfg_sales_order_items si on si.id = f.so_item_id
       join scm.purchase_order_items pi on pi.id = f.purchase_order_item_id
       join scm.purchase_orders po on po.id = pi.purchase_order_id
      where coalesce(v.so_doc_no, si.doc_no) = $1 order by f.created_at`,
    [soDocNo],
  );
  return rows.map((r) => ({ id: r.id, action: r.action, newQty: r.new_qty === null ? null : Number(r.new_qty), status: r.status, note: r.note,
    createdAt: r.created_at, resolvedAt: r.resolved_at, voNo: r.vo_no, poNumber: r.po_number, purchaseOrderId: r.purchase_order_id, itemCode: r.item_code, qty: Number(r.qty) }));
}

export async function resolvePoFlag(db: RenoDb, actor: RenoActor, flagId: string): Promise<void> {
  const [r] = await db.q(
    `update scm.reno_po_line_flags set status = 'RESOLVED', resolved_at = now(), resolved_by = $3 where id = $1 and company_id = $2 and status = 'OPEN' returning id`,
    [flagId, actor.companyId, actor.name],
  );
  if (!r) throw refuse(404, 'flag_not_found', 'That flag is not open.');
}
