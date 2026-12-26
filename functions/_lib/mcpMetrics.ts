/**
 * AI Connector: what each figure of the quick answers means (metric_definition). Each entry is written from the code
 * that computes it, named in `computedIn`; change that code and change the entry. A question that matches none answers
 * "not defined" and nothing is worked out in its place. Pure.
 */
import { NO_GUIDE_NOTE, scrubQuestion } from './mcpHowto';

export interface Metric {
  id: string; label: string; aliases: string[];
  meaning: string; howWorkedOut: string; readFrom: string; freshness: string; lookedAfterBy: string;
  computedIn: string; answeredBy: string[];
}

const HELD_A_MINUTE = 'Read when asked; the same answer may be repeated for up to 1 minute.';

export const METRICS: readonly Metric[] = [
  {
    id: 'occupancy', label: 'Occupancy', aliases: ['occupancy', 'occupancy rate', 'occupied'],
    meaning: 'How much of the available time our rental units were booked.',
    howWorkedOut: 'Booked nights divided by available nights, as a percentage. A month still running is counted up to today. Confirmed, checked-in and checked-out stays count; maintenance blocks, owner stays and cancelled reservations do not. The Dashboard counts each rental unit only for the days it was live and leaves out rent-to-rent units; occupancy_summary counts every listed rental unit for every day, so the two can differ slightly.',
    readFrom: 'Reservations and the unit list (Dashboard, Portfolio).', freshness: HELD_A_MINUTE,
    lookedAfterBy: 'The reservations team and operations (which units are listed).',
    computedIn: 'functions/_lib/revenue.ts, functions/api/dashboard/kpis.ts, functions/_lib/mcpMore.ts summariseOccupancy', answeredBy: ['business_summary', 'occupancy_summary', 'revenue_summary'], // vocab-ok: file names
  },
  {
    id: 'revenue', label: 'Earnings', aliases: ['revenue', 'income', 'reservation income', 'earnings', 'sales'], // vocab-ok: words people ask with
    meaning: 'What the reservations bring in for the period. It is not profit: no costs or owner payouts are taken off.',
    howWorkedOut: 'Each reservation\'s money is split by night into the period. From October 2026 it is the host payout (guest total less the channel\'s fee), or the recorded payout where there is no guest total; before that, the recorded payout. Confirmed, checked-in and checked-out stays count; maintenance blocks, owner stays and cancelled reservations do not. A period still running is counted up to today.',
    readFrom: 'Reservations and their payouts (Dashboard, Portfolio).', freshness: HELD_A_MINUTE,
    lookedAfterBy: 'Reservations and finance (payouts). Shown to management and finance only.',
    computedIn: 'functions/_lib/revenue.ts stayMonths, functions/api/dashboard/kpis.ts', answeredBy: ['business_summary', 'revenue_summary'], // vocab-ok: file names
  },
  {
    id: 'arrears', label: 'Money owed to us', aliases: ['arrears', 'owed to us', 'owes us', 'receivables', 'unpaid guests', 'outstanding balance'],
    meaning: 'Money still owed to us: by direct guests, and on Dream Crafter sales invoices.',
    howWorkedOut: 'Guests: direct reservations, not cancelled, no-show or inquiry, where the amount expected is more than the amount received. Host payouts that channels still owe are shown separately. Customers: sales invoices that are not draft, paid or cancelled and still have a balance; overdue means past the due date. Tenant rent is not tracked as paid or unpaid, so it is not included.',
    readFrom: 'Reservations (Unpaid) and Sales invoices.', freshness: HELD_A_MINUTE,
    lookedAfterBy: 'Finance, who record the payments received.',
    computedIn: 'functions/_lib/mcpMore.ts summariseArrears, functions/_lib/bookingMoney.ts moneySql', answeredBy: ['arrears_summary'],
  },
  {
    id: 'payables', label: 'What we owe', aliases: ['payables', 'we owe', 'owe suppliers', 'owe contractors', 'unpaid bills'],
    meaning: 'What we still owe Dream Crafter suppliers and maintenance contractors.',
    howWorkedOut: 'Purchase invoices that are not draft, paid or cancelled and still have a balance, plus maintenance contractor claims not yet paid. Utility bills and other expenses have no paid or unpaid record, so they are not included.',
    readFrom: 'Purchase invoices and Finance, Accounts payable.', freshness: HELD_A_MINUTE,
    lookedAfterBy: 'Finance.',
    computedIn: 'functions/_lib/mcpMore.ts summarisePayables', answeredBy: ['payables_summary'],
  },
  {
    id: 'vacancy', label: 'Empty units and vacancy', aliases: ['vacancy', 'vacant', 'empty units', 'empty nights', 'empty tonight'],
    meaning: 'Which listed rental units are empty tonight, and how many nights are free in the days ahead.',
    howWorkedOut: 'A unit is empty tonight when no reservation, owner stay or block covers tonight. Vacancy for the days ahead (14 unless asked) is free unit-nights divided by units times days.',
    readFrom: 'The reservation calendar and the unit list.', freshness: HELD_A_MINUTE,
    lookedAfterBy: 'The reservations team and operations.',
    computedIn: 'functions/_lib/mcpConts4.ts summariseVacancy', answeredBy: ['vacancy_summary'],
  },
  {
    id: 'booking_pace', label: 'Reservation pace', aliases: ['booking pace', 'pace', 'on the books', 'pickup', 'forward bookings'], // vocab-ok: words people ask with
    meaning: 'How much is already booked for the next 30, 60 and 90 days, against the same point a month and a year ago.',
    howWorkedOut: 'Live reservations (not cancelled, no-show or inquiry; blocks and owner stays left out) with nights in the window. Only the nights inside the window count and the guest total is shared out by night. "Then" counts what had been booked by that earlier day, using the day the reservation was made; imported reservations carry their import date, so older comparisons can read low.',
    readFrom: 'Reservations.', freshness: HELD_A_MINUTE, lookedAfterBy: 'The reservations team.',
    computedIn: 'functions/_lib/mcpConts4.ts summarisePace', answeredBy: ['booking_pace'],
  },
  {
    id: 'cancellations', label: 'Cancellations and no-shows', aliases: ['cancellation', 'cancellations', 'cancellation rate', 'no show', 'no shows'],
    meaning: 'How many reservations for the period were cancelled or did not turn up.',
    howWorkedOut: 'Reservations whose stay touches the period, blocks and owner stays left out. The rate is cancelled (or no-show) divided by all of them except inquiries.',
    readFrom: 'Reservations.', freshness: HELD_A_MINUTE, lookedAfterBy: 'The reservations team.',
    computedIn: 'functions/_lib/mcpConts4.ts summariseCancellations', answeredBy: ['cancellations_summary'],
  },
  {
    id: 'channel_mix', label: 'Channel mix', aliases: ['channel mix', 'channels', 'by channel', 'booking channels', 'airbnb share'], // vocab-ok: words people ask with
    meaning: 'How the reservations divide between Airbnb, Booking.com, Agoda and direct.',
    howWorkedOut: 'Live reservations (not cancelled, no-show or inquiry) whose stay touches the period, counted by channel with their whole nights and guest total. Average nightly price is guest total divided by nights; length of stay is nights divided by reservations. The Dashboard\'s income by channel is split by night instead.',
    readFrom: 'Reservations and the Dashboard channel split.', freshness: HELD_A_MINUTE, lookedAfterBy: 'The reservations team.',
    computedIn: 'functions/_lib/mcpConts4.ts summariseChannelMix', answeredBy: ['channel_mix'],
  },
  {
    id: 'owner_statement', label: 'Owner statement', aliases: ['owner statement', 'owner statements', 'owner payout', 'net payout', 'payout to owner'], // vocab-ok: words people ask with
    meaning: 'For one owner and one month: what came in, what was taken off, and what the owner is paid.',
    howWorkedOut: 'Income from reservations is split by night into the month. Costs the owner pays (cleaning, utilities, repairs and the like) come off, then the contract applies (profit share, operator share, guaranteed or fixed rent), then any owner adjustments. The result is the Net Payout to Owner. A statement is Draft, then Final, Sent and Paid; with no month named, the answer is the latest closed month.',
    readFrom: 'Finance, Owner statements.', freshness: 'The statement as last generated; a final statement does not change. The answer may be repeated for up to 1 minute.',
    lookedAfterBy: 'Finance, who generate, check and send them.',
    computedIn: 'functions/_lib/ownerStatement.ts, functions/api/statements/generate.ts', answeredBy: ['owner_statement_summary'],
  },
];

export const NOT_DEFINED = 'not defined in The Conts ERP';

export const METRIC_DEFINITION_TOOL = {
  name: 'metric_definition',
  title: 'What a figure means',
  description: `What the figures of the quick answers mean: how each is worked out, where it is read from, how fresh it is and who looks after it. No arguments = the list; id = one figure; question = which figure answers it. A figure that is not in the list answers "${NOT_DEFINED}": say so, and do not work it out from other numbers.`,
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string', description: 'A figure id from the list, e.g. occupancy' }, question: { type: 'string', description: "The person's question about a figure" } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

const STOP = new Set('a an the of in on for to and or is are was were be how what which who our we us my me i do does did have has this that last next month year week today now total number much many mean means meaning defined worked out calculated figure by per with from at it so far rate our ours their there conts erp'.split(' '));
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !STOP.has(w)).map(w => w.replace(/s$/, ''));

/** The figure a question names: all the words of one of its names are in it, and they are at least half of what it asks. */
export function matchMetric(question: string): Metric | null {
  const q = words(question);
  let best: { m: Metric; n: number } | null = null;
  for (const m of METRICS) {
    for (const alias of [m.label, ...m.aliases]) {
      const a = words(alias);
      if (a.length && a.every(w => q.includes(w)) && a.length * 2 >= q.length && a.length > (best?.n ?? 0)) best = { m, n: a.length };
    }
  }
  return best?.m ?? null;
}

export function metricDefinition(args: Record<string, unknown>): { body: Record<string, unknown>; note: string; target: string } {
  const id = String(args.id ?? '').trim();
  const question = String(args.question ?? '').trim().slice(0, 300);
  const known = METRICS.map(m => ({ id: m.id, label: m.label }));
  if (!id && !question) return { body: { figures: known, how: 'Pass id or question for one definition.' }, note: '', target: 'metric:list' };
  const m = id ? METRICS.find(x => x.id === id) ?? null : matchMetric(question);
  const asked = scrubQuestion(id || question);
  if (m) return { body: { matched: true, figure: m }, note: '', target: `metric:${m.id}` };
  return { body: { matched: false, answer: `That figure is ${NOT_DEFINED}. Say so to the person; do not work it out from other numbers.`, figures: known }, note: NO_GUIDE_NOTE, target: asked };
}
