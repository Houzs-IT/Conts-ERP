/* ── LOADED JOINED THIS SET ON 2026-08-22 — the owner's ruling ───────────────

   「once confirmed就代表出货了 就是直接扣库存」
   「draft 没出货，Confirmed就代表出货了 然后delivered只是记录而已，记录送到了」

   LOADED is what the screens call **Confirmed** (vendor/scm/lib/status-pill.ts).
   Until this date it was a PRE-SHIP state: the document was real, the goods were
   packed, and the inventory OUT waited for DISPATCHED. He moved the deduction to
   the confirm step, so Confirmed now means the stock has left and DELIVERED is a
   record that it arrived rather than the thing that moves anything.

   THIS IS A WRITE TRIGGER MOVING, so the safety question is whether it can
   re-deduct a delivery that already shipped. It cannot, twice over:

     · NOTHING IS IN LOADED. PROVEN 2026-08-22, run 32573972467 against
       production: 44 delivery orders — 30 DISPATCHED, 12 DELIVERED, 2 CANCELLED,
       and ZERO in DRAFT / LOADED / IN_TRANSIT / SIGNED / INVOICED. Promoting a
       state nothing occupies cannot retroactively deduct anything, and the 30
       DISPATCHED rows are not touched by this change at all — the OUT fires on a
       TRANSITION, and none of them transitions.
     · THE DEDUCTION IS IDEMPOTENT, and both halves were verified rather than
       assumed. In the application, deductInventoryForDo opens with an existence
       check — count of inventory_movements where source_doc_type='DO' AND
       source_doc_id=<this DO> AND movement_type='OUT'; any row at all and it
       returns without writing. In the database, PROVEN 2026-08-22 (run
       32574476216, check-duplicate-movements.mjs section 0, read from
       pg_indexes): uq_inv_mov_do_source_v2 is live on scm.inventory_movements,
       UNIQUE over (source_doc_type, source_doc_id, item_code, variant_key,
       COALESCE(correction_seq,0)) WHERE source_doc_type='DO'. movement_type is
       NOT in the key, so a second PRIMARY posting of a bucket is refused by
       Postgres even if the existence check were bypassed. The same run reports
       ZERO multi-row DO buckets in production today.

   WHAT ELSE MOVED WITH IT, because a set this file exports is read by others:
   DO_PRESHIP_STATES loses LOADED and is now DRAFT alone, which makes
   DO_NOT_DELIVERED_STATES {DRAFT, CANCELLED} — a Confirmed delivery now COUNTS
   as delivered everywhere the SO coverage engines look, which is the same
   sentence as "its stock is out" and therefore correct rather than incidental.
   The shipped→pre-ship regression guard in PATCH /:id/status follows: LOADED can
   no longer fall back to DRAFT, because doing so would orphan the OUT. */

export const DO_SHIPPED_STATES = [
  'LOADED', 'DISPATCHED', 'IN_TRANSIT', 'SIGNED', 'DELIVERED', 'INVOICED',
] as const;

export const DO_STOCK_OUT_STATES = [...DO_SHIPPED_STATES] as const;

export const DO_STATUSES = [
  'DRAFT', ...DO_SHIPPED_STATES, 'CANCELLED',
] as const;

export const CONFIRM_HOP_STATES = ['LOADED', 'DISPATCHED'] as const;

/** Pre-ship: no stock has left our hands yet. DRAFT alone since 2026-08-22 —
 *  LOADED (= Confirmed) moved into DO_SHIPPED_STATES, see the block above. This
 *  is the set the PATCH /:id/status guard uses to refuse a shipped DO falling
 *  BACK to un-shipped, so shrinking it TIGHTENS that guard rather than loosening
 *  it: LOADED→DRAFT is now refused, which is what stops a Confirmed delivery
 *  orphaning its inventory OUT. */
export const DO_PRESHIP_STATES = ['DRAFT'] as const;

export const DO_NOT_DELIVERED_STATES = [...DO_PRESHIP_STATES, 'CANCELLED'] as const;

export function doCountsAsDelivered(status: string | null | undefined): boolean {
  const s = String(status ?? '').toUpperCase();
  return !(DO_NOT_DELIVERED_STATES as readonly string[]).includes(s);
}

export const DO_NOT_DELIVERED_IN_LIST =
  `(${DO_NOT_DELIVERED_STATES.map((s) => `"${s}"`).join(',')})`;

export const DO_NOT_INVOICEABLE_STATES = ['DRAFT', 'CANCELLED'] as const;

export function doCountsAsInvoiceable(status: string | null | undefined): boolean {
  const s = String(status ?? '').toUpperCase();
  return !(DO_NOT_INVOICEABLE_STATES as readonly string[]).includes(s);
}

export const DO_NOT_INVOICEABLE_IN_LIST =
  `(${DO_NOT_INVOICEABLE_STATES.map((s) => `"${s}"`).join(',')})`;

/* ----------------------------------------------------------------------------
 * WHICH DELIVERIES MAY BE INVOICED — the owner's ruling, 2026-08-18:
 *   "DISPATCHED, IN_TRANSIT, SIGNED, DELIVERED — 这些 status 都可以转 SI"
 *
 * SUPERSEDED ON MEMBERSHIP, 2026-08-19, and LOADED joined the set. PR #2485
 * carries the owner's next-day decision: a Sales Invoice may be raised from
 * EVERY confirmed delivery order — anything past DRAFT that is not CANCELLED —
 * with no "Mark signed" step in front of it. That is the broader ruling and it
 * is the one in force.
 *
 * It is also the one the SERVER has always enforced, which is why it wins on
 * evidence and not only on date. The SI-from-DO create refuses exactly one
 * source status — `if (doHeader.status === 'CANCELLED') -> 409 do_cancelled`,
 * routes/sales-invoices.ts — and has never refused an un-signed or un-dispatched
 * one. A four-state list here would have made this file the first thing in the
 * system to REFUSE a LOADED delivery its invoice, which is a new restriction
 * wearing the clothes of a de-duplication.
 *
 * What did NOT change with it is the reason this constant exists at all: the
 * rule has ONE home. The 2026-08-18 work moved it out of two hand-typed
 * frontend lists into this file, put the frontend twin under
 * check-shared-mirrors.mjs --strict, and made the server ENFORCE it rather than
 * letting each screen decide. Membership is the owner's to set; having a single
 * place for him to set it is what stops the next screen disagreeing.
 *
 * A SEPARATE declaration from DO_SHIPPED_STATES on purpose, because the two
 * answer different questions and only one of them is about money-in:
 *   DO_SHIPPED_STATES     — has the stock left our hands? (drives DO_STOCK_OUT_STATES,
 *                           which reconcile-ledger.ts and the money audits read)
 *   SI_TRANSFERABLE_DO_STATES — may a Sales Invoice be raised from it?
 *
 * The difference is INVOICED, and folding it in would have been the expensive
 * kind of tidy: DO_STOCK_OUT_STATES is `[...DO_SHIPPED_STATES]`, so dropping
 * INVOICED from the shipped set would tell the ledger that an INVOICED delivery's
 * stock never left. INVOICED is a legal scm.do_status enum label, so a row can
 * carry it even though routes/unbilled-deliveries.ts:13 measured that NOTHING in
 * this codebase writes it.
 *
 * This is the system's ONLY definition of invoice-transferable. It replaced a
 * hand-typed ['signed','delivered'] that was the narrowest of three live
 * spellings, and — the part worth remembering — that narrowness was a
 * MULTI-ORGANISATION defect, not a status one. The predicate carries no company
 * term and never did; it fired on one organisation because of DATA. 2990's source
 * system has no "delivered" step, so its imported deliveries sit at DISPATCHED,
 * while the HOUZS AutoCount carry-overs came in as literal 'DELIVERED'. One
 * build, one permission set, and 2990 was told the transfer did not exist.
 * See docs/modules/document-conversion.md.
 * -------------------------------------------------------------------------- */
export const SI_TRANSFERABLE_DO_STATES = [
  'LOADED', 'DISPATCHED', 'IN_TRANSIT', 'SIGNED', 'DELIVERED',
] as const;

export type SiTransferableDoState = (typeof SI_TRANSFERABLE_DO_STATES)[number];

export type DoShippedState = (typeof DO_SHIPPED_STATES)[number];
export type DoStockOutState = (typeof DO_STOCK_OUT_STATES)[number];
export type DoStatus = (typeof DO_STATUSES)[number];
