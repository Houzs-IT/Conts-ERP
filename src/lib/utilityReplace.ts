/** A bill finance sent back, uploaded again on Scan bills (owner, 30 Dec 2026: the provider changed a bill, finance
 *  rejected its payment request, and the new page was refused as already recorded). The new page takes the old bill's
 *  place and the same request goes to finance again with the new file. Only a bill whose request came back, rejected or
 *  withdrawn, is replaced, and only when the row names it: nothing is replaced that the screen did not show
 *  (functions/_lib/utilityReplace.ts). Amounts in sen. */
export interface SentBackBill {
  /** The bill on file (expenses.id): what a row sends back to say which bill it replaces. */
  id: string;
  /** What it was looked up by: a row changed to another unit, kind or month no longer replaces it. */
  unitId: string; kind: string; billMonth: string;
  requestNo: string | null; status: string; reason: string | null;
  /** The whole bill, as its request asks for it. */
  amountSen: number;
  /** The owner's own part typed by hand on it (a previous balance, say): not carried to the new page, only mentioned. */
  typedPartSen: number;
  /** Who bears it (expenses.charge_to): the new page keeps it. */
  chargeTo: string;
  periodFrom: string | null; periodTo: string | null;
  /** Why it cannot be replaced, whatever the page says (split with other units, its statement final), or null. */
  problem: string | null;
}
/** What the row now says of the page that would replace it. */
export interface NewPage { amountSen: number | null; periodFrom?: string | null; periodTo?: string | null; ownerPaid?: boolean }

/** The bill the row would replace while it is still the one it was looked up for, else null. */
export const replacedBy = (old: SentBackBill | null | undefined, row: { unitId: string; kind: string; billMonth: string }): SentBackBill | null =>
  old && old.unitId === row.unitId && old.kind === row.kind && old.billMonth === row.billMonth ? old : null;

/** Finance sent it back as paid already, or as a duplicate ("PAYMENT DONE", "paid", "already paid"; the last two words are
 *  the Chinese for "pay" and "duplicate"): sent again, it could be paid twice. */
export const mayBePaid = (reason: string | null | undefined): boolean => /\bpaid\b|\bpayment\s+(?:(?:is|was|has|been|already)\s+)*(?:done|made)\b|\bduplicat|\u4ed8|\u91cd\u590d/i.test(reason ?? '');

/** The reason opens by saying it is paid: "paid", "already paid", "PAYMENT DONE", "this bill has been paid" (the last two
 *  alternatives are the Chinese for "already paid" and "paid"). */
const SAYS_PAID = /^[\s"'(.:*-]*(?:(?:(?:this|the|it|it['\u2019]s|bill|is|was|has|been|already|all|fully|we|finance)\s+)*(?:paid\b(?!\s+(?:part|half))|payment\s+(?:(?:is|was|has|been|already)\s+)*(?:done|made)\b)|\u5df2\u7ecf?\u4ed8|\u4ed8\u6b3e?\u4e86)/i;
/** Finance rejected the request because its bills are paid already: nothing is left to fix, and sent again they would be
 *  paid twice, so "Sent back to fix" leaves it out (owner, 30 Dec 2026). Narrower than mayBePaid, as leaving out a bill
 *  that still has to be paid is the worse mistake: "not paid yet", "partly paid", "to be paid by the owner", "duplicate"
 *  or a question stays on the list, and so does a request its sender withdrew. */
export const paidAlready = (r: { status: string; reason?: string | null }): boolean =>
  r.status === 'REJECTED' && !/[?\uff1f]/.test(r.reason ?? '') && SAYS_PAID.test(r.reason ?? '');

/** Both print their period, and they share no more than the day the meter was read: another bill put under the same
 *  month, not this one again. */
export function otherPeriod(old: Pick<SentBackBill, 'periodFrom' | 'periodTo'>, page: Pick<NewPage, 'periodFrom' | 'periodTo'>): boolean {
  if (!old.periodFrom || !old.periodTo || !page.periodFrom || !page.periodTo) return false;
  if (old.periodFrom === page.periodFrom && old.periodTo === page.periodTo) return false;
  return page.periodFrom >= old.periodTo || page.periodTo <= old.periodFrom;
}

/** Why this page cannot take the old bill's place, or null when it can. */
export const replaceProblem = (old: SentBackBill, page: NewPage): string | null =>
  old.problem ?? (otherPeriod(old, page) ? 'It covers other days than this page, so this page is another bill: check the bill month.' : null);

/** Ticked without being asked only when the page changes the bill's amount and finance did not call it paid: anything
 *  else goes to finance again only when a person ticks it. */
export const tickReplace = (old: SentBackBill, page: NewPage): boolean =>
  !replaceProblem(old, page) && page.amountSen != null && page.amountSen !== old.amountSen && !mayBePaid(old.reason);

/** What the row says about the bill it replaces, a sentence each. `rm` prints an amount (src/lib/format.ts). */
export function replaceNotes(old: SentBackBill, page: NewPage, rm: (sen: number) => string): string[] {
  const why = old.status === 'REJECTED' ? `rejected by finance${old.reason ? `: ${old.reason}` : ''}` : 'withdrawn';
  const which = `the ${rm(old.amountSen)} bill on ${old.requestNo ?? 'its payment request'} (${why})`;
  const problem = replaceProblem(old, page);
  if (problem) return [`Already recorded: ${which}.`, problem];
  const again = page.ownerPaid ? 'The owner paid this one, so that request is not sent again.' : 'The same request goes to finance again.';
  return [
    `Replaces ${which}. ${again}`,
    ...(!page.ownerPaid && mayBePaid(old.reason) ? ['Finance may have paid it already: tick it only if it still has to be paid.']
      : page.amountSen === old.amountSen ? ['The amount is the same as before: check it, then tick it to send it again.'] : []),
    ...(old.chargeTo !== 'owner' ? ['As before, it is not deducted from the owner.'] : []),
    ...(old.typedPartSen > 0 ? [`The old bill had ${rm(old.typedPartSen)} as the owner's own part: type it again if it still applies.`] : []),
  ];
}
