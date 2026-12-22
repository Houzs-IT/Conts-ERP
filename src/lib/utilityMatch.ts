/** Which unit a scanned utility bill page is for (spec docs/superpowers/specs/2026-10-27-utility-bills-design.md §5.3-5.4;
 *  plan docs/superpowers/plans/2026-11-02-utility-bill-scan.md Task 3). Each account of the bill's kind is scored:
 *    decisive  the full account number;
 *    strong    the visible digits of a masked number, the deposit, the previous meter reading = the account's last one;
 *    supporting  the building or the owner's name.
 *  Green: one account with a decisive clue, or two strong ones, and no other account with a strong clue. Amber: any
 *  other clue (a building or owner name alone is never green). Red: nothing, or a page with no current charges or month.
 *  The amount is Caj Semasa, this period's charges (chew, 3 Nov 2026), never the amount due; 0 or a credit is never green.
 *  A bill goes in once (chew, 21 Dec 2026): a page whose own number is on a bill already recorded says so, whatever month
 *  that one went in under. */
export type BillReadLite = {
  kind: string; billMonth: string | null; currentChargesSen: number | null; accountNoVisible: string | null; accountNoFull: string | null;
  depositSen: number | null; buildingName: string | null; ownerName: string | null; meterPrevious: number | null;
  /** The bill's own number, as printed. */
  invoiceNo?: string | null;
};
export type AccountMark = {
  accountId: string; unitId: string; kind: string; accountNo: string | null; depositSen: number | null;
  building: string | null; ownerName: string | null; lastMeterReading: number | null;
};
export type RecentBill = { unitId: string; kind: string; billMonth: string; amountSen: number };
/** A recorded bill that was scanned: `no` is its own number (billNoKey), `amountSen` the whole bill. */
export type NumberedBill = RecentBill & { no: string; label: string };
export type Match = {
  colour: 'green' | 'amber' | 'red'; accountId: string | null; alreadyRecorded: boolean;
  candidates: { accountId: string; clues: string[] }[]; reasons: string[];
};

/** A bill's own number as two are compared: its letters and digits, in capitals ("INV 2026-1104" is "INV20261104"). Null
 *  when too little is printed to tell two bills apart. */
export function billNoKey(billNo: unknown): string | null {
  const key = (typeof billNo === 'string' ? billNo : '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key.length >= 5 && /[0-9]/.test(key) ? key : null;
}

/** The recorded bill a page is the same paper as: its number and kind, on the same unit or for the same amount. The
 *  number alone is not enough: two buildings' offices can both number a bill IN0040001. */
export function sameBill<T extends NumberedBill>(bill: { no: string | null; kind: string; unitId: string | null; amountSen: number | null }, recorded: T[]): T | null {
  if (!bill.no) return null;
  return recorded.find(r => r.no === bill.no && r.kind === bill.kind && (r.unitId === bill.unitId || (bill.amountSen != null && r.amountSen === bill.amountSen))) ?? null;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const digits = (s: string) => s.replace(/[^0-9X]/gi, '').toUpperCase();
const words = (s: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** A printed number with masked digits (TNB: 2104010945XX02) against one on file: the digits before the mask begin it
 *  and those after end it. At least six digits must show to count. A number with no mask must be equal. */
export function accountNoMatches(printed: string, onFile: string): boolean {
  const p = digits(printed), f = digits(onFile);
  if (!p || !f) return false;
  if (!p.includes('X')) return p === f;
  const head = p.slice(0, p.indexOf('X')), tail = p.slice(p.lastIndexOf('X') + 1);
  return head.length + tail.length >= 6 && f.startsWith(head) && f.endsWith(tail) && f.length >= head.length + tail.length;
}

const nameMatches = (printed: string | null, onFile: string | null) => {
  const a = words(printed), b = words(onFile);
  return !!a && !!b && (a.includes(b) || b.includes(a));
};

export function matchBill(read: BillReadLite, accounts: AccountMark[], recent: RecentBill[], numbered: NumberedBill[] = []): Match {
  const scored = accounts.filter(a => a.kind === read.kind).map(a => {
    const decisive: string[] = [], strong: string[] = [], supporting: string[] = [];
    if (read.accountNoFull && a.accountNo && digits(read.accountNoFull) === digits(a.accountNo)) decisive.push(`account ${read.accountNoFull}`);
    else if (read.accountNoVisible && a.accountNo && accountNoMatches(read.accountNoVisible, a.accountNo)) {
      (read.accountNoVisible.toUpperCase().includes('X') ? strong : decisive).push(`account ${read.accountNoVisible}`);
    }
    if (read.depositSen != null && a.depositSen != null && read.depositSen === a.depositSen) strong.push(`deposit ${(a.depositSen / 100).toFixed(2)}`) /* no format.ts here: node --test loads this file on its own */;
    if (read.meterPrevious != null && a.lastMeterReading != null && read.meterPrevious === a.lastMeterReading) strong.push(`meter reading ${read.meterPrevious}`);
    if (nameMatches(read.buildingName, a.building)) supporting.push('building');
    if (nameMatches(read.ownerName, a.ownerName)) supporting.push('owner name');
    return { a, decisive, strong, supporting, clues: [...decisive, ...strong, ...supporting] };
  }).filter(s => s.clues.length);

  const withStrong = scored.filter(s => s.decisive.length || s.strong.length);
  const best = scored.find(s => s.decisive.length || s.strong.length >= 2);
  const reasons: string[] = [];
  let colour: Match['colour'];
  let pick: (typeof scored)[number] | undefined;
  if (best && withStrong.length === 1) { colour = 'green'; pick = best; }
  else if (withStrong.length === 1) { colour = 'amber'; pick = withStrong[0]; }
  else if (withStrong.length > 1) { colour = 'amber'; reasons.push('Clues point to more than one unit'); }
  else if (scored.length === 1) { colour = 'amber'; pick = scored[0]; }
  else if (scored.length > 1) { colour = 'amber'; reasons.push('Clues point to more than one unit'); }
  else { colour = 'red'; reasons.push('No unit matched'); }
  if (pick) reasons.unshift(`${pick.clues.join(' + ')} match`);

  if (read.currentChargesSen == null || read.billMonth == null) { colour = 'red'; reasons.push('The current charges or the month could not be read'); }
  else if (read.currentChargesSen <= 0) { reasons.push('Current charges read as 0 or a credit: check the bill'); if (colour === 'green') colour = 'amber'; }

  let alreadyRecorded = false;
  if (pick && read.billMonth) {
    const unitBills = recent.filter(r => r.unitId === pick!.a.unitId && r.kind === read.kind);
    if (unitBills.some(r => r.billMonth === read.billMonth)) { alreadyRecorded = true; reasons.push('Already recorded'); }
    const before = unitBills.filter(r => r.billMonth < read.billMonth!).sort((x, y) => (x.billMonth < y.billMonth ? 1 : -1)).slice(0, 3);
    if (read.currentChargesSen != null && before.length) {
      const usual = before.reduce((n, r) => n + r.amountSen, 0) / before.length;
      if (usual > 0 && read.currentChargesSen > usual * 1.5) { reasons.push('Much higher than usual'); if (colour === 'green') colour = 'amber'; }
      else if (usual > 0 && read.currentChargesSen < usual * 0.5) { reasons.push('Much lower than usual'); if (colour === 'green') colour = 'amber'; }
    }
  }
  const same = sameBill({ no: billNoKey(read.invoiceNo), kind: read.kind, unitId: pick?.a.unitId ?? null, amountSen: read.currentChargesSen }, numbered);
  if (same) {
    if (!alreadyRecorded) { alreadyRecorded = true; reasons.push('Already recorded'); }
    reasons.push(`Same bill number as ${same.label}, ${MONTH_NAMES[Number(same.billMonth.slice(5, 7)) - 1]} ${same.billMonth.slice(0, 4)}`);
  }
  return {
    colour, accountId: pick?.a.accountId ?? null, alreadyRecorded,
    candidates: (pick ? [pick] : scored).map(s => ({ accountId: s.a.accountId, clues: s.clues })),
    reasons,
  };
}
