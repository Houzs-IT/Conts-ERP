/** Who pays for a clean (tasks.charge_to, migration 0455; chew, 8 Dec 2026): the owner, whose charge the owner statement
 *  deducts before the share, as for every clean so far; or The Conts, whose charge stays on the unit's costs as the record
 *  ("paid by The Conts") and never reaches the owner statement, as data fix 0450i did by hand for A-39-01's clean of
 *  16 Nov 2026. Shared by the cleaning routes, job profit and the clean's panel. */
export const CLEAN_PAYERS = ['owner', 'the_conts'] as const;
export type CleanPayer = (typeof CLEAN_PAYERS)[number];

export const isCleanPayer = (v: unknown): v is CleanPayer => v === 'owner' || v === 'the_conts';

/** A job's payer as stored: empty (every clean before 0455) is the owner. */
export const payerOf = (v: string | null | undefined): CleanPayer => (v === 'the_conts' ? 'the_conts' : 'owner');

/** An owner's own nights in their unit (reservations.channel). */
export const OWNER_STAY = 'owner_stay';

/** Who a clean is charged to, by the stay it follows. After the owner's own stay it is never the owner statement's,
 *  whatever the job says (chew agreed, 22 Dec 2026): the owner pays for that clean apart, directly or by O2, and the
 *  clean itself is only the record on the unit (functions/_lib/ownStay.ts). After any other stay it is the job's own
 *  choice. */
export const payerFor = (chargeTo: string | null | undefined, stayChannel: string | null | undefined): CleanPayer =>
  (stayChannel === OWNER_STAY ? 'the_conts' : payerOf(chargeTo));

/** Why who pays is not a choice on that clean, and how the owner is charged for it instead. */
export const OWN_STAY_PAYER = "After the owner's own stay the cleaning job is not on the owner statement. To charge the owner, add an owner adjustment (O2), or record the payment in Money received.";

/** The choices in the clean's panel, in Maintenance's "Who pays" words. */
export const CLEAN_PAYER_LABEL: Record<CleanPayer, string> = { owner: 'Owner (sharing)', the_conts: 'Company' };

/** The payer as the screens print it when it is not a choice: the owner, apart from the statement, after their own stay. */
export const payerLabel = (chargeTo: string, ownStay = false): string =>
  (ownStay && chargeTo === 'the_conts' ? 'Owner (own stay)' : isCleanPayer(chargeTo) ? CLEAN_PAYER_LABEL[chargeTo] : chargeTo);

/** What choosing who pays does to the clean, as the clean's panel and History's edit say it: `charged` once the clean
 *  has its charge to the unit; `done` for a finished clean not charged yet (charged later, from the unit's costs). */
export function payerEffect(chargeTo: CleanPayer, charged: boolean, done = false): string {
  if (chargeTo === 'the_conts') {
    if (charged) return "The charge stays on the unit's costs as a record, off the owner statement.";
    return `${done ? 'Once charged' : 'When complete'}, it is recorded on the unit's costs, off the owner statement.`;
  }
  if (charged) return 'The owner statement deducts the charge before the share.';
  return done ? 'Once charged, the owner statement deducts the charge before the share.' : 'When complete, it is charged to the unit for the owner statement.';
}

/** Why this person cannot change who pays (the clean's `cost.payer` from GET /api/housekeeping/tasks/:id), or null when
 *  they can: the owner's own stay, a final month, a charge paid by another payer, or a clean already charged without Full
 *  Operations access. */
export const payerLock = (p: { fixed: string | null; mayChange: boolean }): string | null =>
  p.fixed ?? (p.mayChange ? null : 'Only people with Full Operations access can change who pays once the clean is charged.');

export type BilledSource = 'statement' | 'charged' | 'quote' | 'price' | 'none' | 'own_stay';

/** What a clean bills, for its job profit (functions/_lib/jobProfit.ts cleaningMoney): the owner's charge on the
 *  statement once charged; nothing when The Conts pays (its charge, or the job's own choice before it is charged), nor
 *  after the owner's own stay ('own_stay': what the owner pays for it is an O2 or a receipt, not on the job); else the
 *  job's own amount (a quote on a unit, the client's price on an external job) or the list price, not billed yet. */
export function cleanBilled(c: {
  ownerCharge: number | null; companyCharge: boolean; jobPayer: string | null | undefined; stayChannel?: string | null;
  jobAmount: number | null; listPrice: number | null; onUnit: boolean;
}): { billed: number; billedSource: BilledSource } {
  if (c.ownerCharge != null) return { billed: c.ownerCharge, billedSource: 'statement' };
  if (c.companyCharge || (c.onUnit && payerFor(c.jobPayer, c.stayChannel) === 'the_conts')) {
    return { billed: 0, billedSource: c.stayChannel === OWNER_STAY ? 'own_stay' : 'none' };
  }
  if (c.jobAmount != null) return { billed: c.jobAmount, billedSource: c.onUnit ? 'quote' : 'charged' };
  if (c.listPrice != null) return { billed: c.listPrice, billedSource: 'price' };
  return { billed: 0, billedSource: 'none' };
}
