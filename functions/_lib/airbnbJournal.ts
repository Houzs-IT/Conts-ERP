/** The journal entry for one Airbnb payout (finance, 18 Dec 2026), from its breakdown (airbnbPayouts.ts):
 *    Dr bank                the whole transfer;
 *    Cr reservations        one line per booking (finance: "choose option 2", not netted across bookings);
 *    Cr company income      one line per booking and income type, to that type's account;
 *    Dr host cancellation   one line per booking;
 *    Cr other Airbnb lines  one line each (a quarterly rebate).
 *  A line whose money is negative (Airbnb took more back than it paid on that booking) goes to the other side.
 *  Only a settled payout gets one ("only allowed to create journal after every breakdown is settled").
 *  Account codes (finance, 18 Dec 2026; 810-0030 "for all the rest first, then let me change it"): `accounts` holds
 *  one per slot — bank, stay, host_fee, other — and one per income type or sub-type id. Company income takes its
 *  sub-type's code, else its type's, else the code of the type its kind defaults to.
 *  Every booking's line names its unit (finance, 21 Dec 2026: the system makes the entry "with units", so the books can
 *  be read unit by unit): the unit the booking is on, or for a guest who moved part-way, one line per unit, the money
 *  shared by the nights spent in each, as the owner statement shares it (unitMoves.ts byNights). The bank line and a
 *  line with no booking (a rebate) name none. Pure; amounts in sen. */
import type { IncomeKind } from './airbnbRecon';
import type { PayoutBreakdown, PayoutPart } from './airbnbPayouts';

export type Slot = 'bank' | 'stay' | 'host_fee' | 'other';
/** Slot or income type id → account code. */
export type JournalAccounts = Readonly<Record<string, string | undefined>>;

/** The finance-given codes, 18 Dec 2026. */
export const DEFAULT_JOURNAL_ACCOUNTS: JournalAccounts = {
  bank: '310-0010', stay: '550-0010', host_fee: '660-0020', other: '810-0030',
  'ait-aircover': '800-0020', 'ait-additional': '810-0030', 'ait-early-late': '800-0010', 'ait-pickup': '550-0080',
  'ait-others': '810-0030', 'ait-compensation': '810-0030', 'ait-recovered': '810-0030', 'ait-cancelled-paid': '810-0020',
};

/** The income type each kind of company income is when finance has not chosen one (migration 0259's system keys). */
const KIND_TYPE: Record<IncomeKind, string> = {
  aircover: 'ait-aircover', additional_charge: 'ait-additional', recovered: 'ait-recovered', cancelled_paid: 'ait-cancelled-paid',
};

export interface JournalLine {
  accountCode: string; debitSen: number; creditSen: number;
  /** What the line is: the part, then the booking (code · guest). */
  notes: string;
  /** For grouping on screen: the slot or income type id. */
  key: string;
  /** The unit the line's booking was spent in (units.id), and its code for the screen; null for the bank line, a line
   *  with no booking, and a booking the system does not hold. */
  unitId: string | null;
  unit: string | null;
}
/** A unit a booking was spent in, and its nights there: one for most bookings, two for a guest who moved. */
export interface UnitShare { unitId: string; unit: string; nights: number }

/** `amount` shared over `nights` as the owner statement shares a moved stay (unitMoves.ts byNights): each part but the
 *  last with nights rounded to the sen, that last one the rest, so the parts add up to the amount. With no nights at all
 *  the first part takes it whole. */
export function shareByNights(amount: number, nights: number[]): number[] {
  const total = nights.reduce((a, b) => a + b, 0), last = nights.map(n => n > 0).lastIndexOf(true);
  if (total <= 0 || last < 0) return nights.map((_, i) => (i === 0 ? amount : 0));
  const out = nights.map((n, i) => (i === last ? 0 : Math.round((amount * n) / total)));
  out[last] = amount - out.reduce((a, b) => a + b, 0);
  return out;
}
export type JournalResult =
  | { ok: true; lines: JournalLine[]; debitSen: number; creditSen: number }
  | { ok: false; reason: string };

/** The account key of a part: its slot, or its income type. */
export function keyOf(p: Pick<PayoutPart, 'kind' | 'typeId' | 'subTypeId' | 'incomeKind'>): string {
  if (p.kind !== 'company') return p.kind;
  return p.subTypeId ?? p.typeId ?? (p.incomeKind ? KIND_TYPE[p.incomeKind] : 'ait-others');
}

const LABEL: Record<Slot, string> = { bank: 'Airbnb payout', stay: 'Reservation', host_fee: 'Host cancellation fee', other: 'Airbnb' };

export function journalFor(
  payout: { paidOut: number; txnDate: string },
  b: PayoutBreakdown,
  accounts: JournalAccounts,
  typeNames: Readonly<Record<string, string>> = {},
  /** Each booking's units, by confirmation code (journal.ts unitSharesOf). */
  unitsOf: Readonly<Record<string, readonly UnitShare[]>> = {},
): JournalResult {
  if (!b.linked) return { ok: false, reason: 'This payout’s lines are not known yet: upload its Airbnb file again.' };
  if (b.difference) return { ok: false, reason: 'The lines do not add up to the transfer.' };
  if (!b.settled) return { ok: false, reason: `Not settled yet: ${b.unsettled.join(', ')}.` };

  const codeOf = (key: string) => accounts[key] ?? (key.startsWith('ait-') ? accounts['ait-others'] : undefined);
  const missing = new Set<string>();
  // One line per account key and booking (a line with no booking, e.g. a rebate, stays on its own).
  const groups = new Map<string, { key: string; parts: PayoutPart[] }>();
  for (const p of b.parts) {
    const key = keyOf(p);
    const g = `${key}|${p.code ?? `#${p.id}`}`;
    if (!groups.has(g)) groups.set(g, { key, parts: [] });
    groups.get(g)!.parts.push(p);
  }

  const lines: JournalLine[] = [];
  const bank = codeOf('bank');
  if (!bank) missing.add('bank');
  else lines.push({ accountCode: bank, debitSen: Math.max(payout.paidOut, 0), creditSen: Math.max(-payout.paidOut, 0), notes: `${LABEL.bank} ${payout.txnDate}`, key: 'bank', unitId: null, unit: null });

  for (const { key, parts } of groups.values()) {
    const value = parts.reduce((n, p) => n + p.value, 0);
    if (!value) continue;
    const account = codeOf(key);
    if (!account) { missing.add(key); continue; }
    const p = parts[0]!;
    const what = key in LABEL ? LABEL[key as Slot] : typeNames[key] ?? key;
    const who = p.code ? [p.code, p.guest].filter(Boolean).join(' · ') : p.details ?? p.type;
    // One line per unit the booking was spent in (none known: one line with no unit). Money in is a credit; money out
    // (negative) a debit.
    const shares = p.code ? unitsOf[p.code] ?? [] : [];
    const amounts = shares.length > 1 ? shareByNights(value, shares.map(s => s.nights)) : [value];
    amounts.forEach((v, i) => {
      if (!v) return;
      const s = shares[i] ?? null;
      lines.push({ accountCode: account, debitSen: Math.max(-v, 0), creditSen: Math.max(v, 0), notes: `${what}: ${who}`, key, unitId: s?.unitId ?? null, unit: s?.unit ?? null });
    });
  }
  if (missing.size) return { ok: false, reason: `No account code for: ${[...missing].map(k => typeNames[k] ?? k).join(', ')}.` };

  const debitSen = lines.reduce((n, l) => n + l.debitSen, 0), creditSen = lines.reduce((n, l) => n + l.creditSen, 0);
  if (debitSen !== creditSen) return { ok: false, reason: 'Debits and credits do not agree.' };
  return { ok: true, lines, debitSen, creditSen };
}
