export const occupancyLabel = (pct: number): string => `${pct.toFixed(2)}%`;

export type Contract = 'LT' | 'PS';

export type ReportGroup = 'PS' | 'LT' | 'RTR' | 'MANAGE' | 'OWN' | 'NONE';
export const REPORT_GROUPS: readonly ReportGroup[] = ['PS', 'LT', 'MANAGE', 'RTR', 'OWN', 'NONE'];
export const GROUP_NAME: Record<ReportGroup, string> = {
  PS: 'Profit sharing', LT: 'Long term', RTR: 'Rent to rent', MANAGE: 'Listing management', OWN: 'Own use', NONE: 'No contract',
};
export const OWNER_BASE_NAME: Record<ReportGroup, string> = {
  PS: 'GRR (guaranteed minimum)', LT: "Owner's part of the rent", RTR: 'Rent to owner', MANAGE: "Owner's part of the rent",
  OWN: 'Rent to owner', NONE: 'No contract yet (all shown as the owner part)',
};

export type ReportView = ReportGroup | 'all';
export interface ReportWords { income: string; deduction: string; net: string; result: string; company: string }
export function reportWords(view: ReportView): ReportWords {
  const kind = view === 'MANAGE' || view === 'RTR' ? 'Rental' : view === 'all' || view === 'OWN' ? '' : 'Reservation';
  const fee = view === 'PS' || view === 'MANAGE';
  const rent = view === 'LT' ? 'LT Rent Income' : view === 'RTR' ? 'RTR Rent Income' : view === 'OWN' ? 'Own use cost' : view === 'NONE' ? 'Company Income' : null;
  const result = fee ? 'Operator share' : rent ?? 'Operator share / Rent Income';
  const company = fee ? 'Management Income' : rent ?? 'Management Income / Rent Income';
  return kind
    ? { income: `${kind} Income`, deduction: `${kind} Deduction`, net: `Net ${kind} Income`, result, company }
    : { income: 'Income', deduction: 'Deduction', net: 'Net Income', result, company };
}

export interface ReportItem {
  on?: string; to?: string; label: string; note?: string; amount: number; pieces?: StayPiece[];
  stayId?: string;
  moved?: ItemMoved;
}
export interface ItemMoved { side: 'from' | 'to'; otherCode: string; movedOn: string; nights: number; amount: number; stayNights: number; stayAmount: number }
export const movedText = (m: ItemMoved, day: (d: string) => string): string =>
  `${m.side === 'from' ? 'Moved to' : 'Moved from'} ${m.otherCode} on ${day(m.movedOn)}`;
const nightsFrom = (a: string, b: string) => Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5));
export function moveSplit(amount: number, checkIn: string, movedOn: string, checkOut: string): { nights: number; amount: number }[] {
  const all = nightsFrom(checkIn, checkOut), before = nightsFrom(checkIn, movedOn);
  const first = all ? Math.round((amount * before) / all) : 0;
  return [{ nights: before, amount: first }, { nights: all - before, amount: amount - first }];
}
export const movedCalc = (m: ItemMoved, money: (sen: number) => string): string =>
  `${money(m.stayAmount)} × ${m.nights}/${m.stayNights} ${m.stayNights === 1 ? 'night' : 'nights'} = ${money(m.amount)}`;
export const ITEM_KEYS = ['income', 'cleaning', 'electricity', 'water', 'internet', 'sewerage', 'additional', 'misc', 'o2'] as const;
export type ItemKey = typeof ITEM_KEYS[number];
export type ReportItems = Record<ItemKey, ReportItem[]>;

export interface StayPiece { amount: number; nights: number; of: number }

export const stayCalc = (pieces: readonly StayPiece[], money: (sen: number) => string): string =>
  pieces.map(p => `${money(p.amount)} × ${p.nights}/${p.of} ${p.of === 1 ? 'night' : 'nights'}`).join(' + ');

export interface OverallInput {
  contract: Contract;
  revenue: number; cleaning: number; utilities: number; additional: number; misc: number;
  electricity: number; water: number; internet: number; sewerage: number;
  ownerPct: number;
  /** PS only: the operator's share is rounded and the owner has the rest (PS YGRR from November 2026, as its statement works
   *  it: 3,869.86 x 25% = 967.465, so 967.47 and 2,902.39), not the owner's share rounded. Left out: the owner's is rounded. */
  operatorRounds?: boolean;
  agentPct?: number;
  agentSen?: number;
  ltGrr: number;
  o1Sen?: number;
  ownerBaseSen?: number;
  o2: number;
  topUp?: number;
  grrTracker?: { earned: number; before: number; from: string } | null;
  late?: number;
  nights: number; days: number;
}

export interface OverallFigures extends OverallInput {
  late: number; topUp: number;
  deductions: number; gp: number; o1: number; ownerBase: number; payout: number; gainLoss: number;
  agent: number; company: number;
  occupancy: number;
  revPerNight: number;
  margin: number;
  breakEven: number;
}

const roundSen = (x: number): number => Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6)));

export function overallFigures(i: OverallInput): OverallFigures {
  const deductions = i.cleaning + i.utilities + i.additional + i.misc;
  const gp = i.revenue - deductions;
  const o1 = i.contract !== 'PS' ? 0 : i.o1Sen ?? (i.operatorRounds ? gp - roundSen((gp * (100 - i.ownerPct)) / 100) : roundSen((gp * i.ownerPct) / 100));
  const ownerBase = i.ownerBaseSen ?? (i.contract === 'PS' ? Math.max(o1, i.ltGrr) : i.ltGrr);
  const late = i.late ?? 0, topUp = i.topUp ?? 0;
  const gainLoss = gp - ownerBase - topUp + late;
  const agent = i.contract === 'PS' ? Math.max(0, roundSen((gp * (i.agentPct ?? 0)) / 100)) : i.agentSen ?? 0;
  return {
    ...i, late, topUp, deductions, gp, o1, ownerBase,
    payout: ownerBase + topUp + i.o2,
    gainLoss, agent, company: gainLoss - agent,
    occupancy: i.days ? (i.nights / i.days) * 100 : 0,
    revPerNight: i.nights ? Math.round(i.revenue / i.nights) : 0,
    margin: i.revenue ? (gp / i.revenue) * 100 : 0,
    breakEven: deductions + i.ltGrr,
  };
}

export const SUMMED = ['revenue', 'cleaning', 'utilities', 'electricity', 'water', 'internet', 'sewerage', 'additional', 'misc', 'deductions', 'gp', 'ltGrr', 'o1', 'topUp', 'o2', 'late',
  'ownerBase', 'payout', 'gainLoss', 'agent', 'company', 'breakEven', 'nights', 'days'] as const;
export type Summed = typeof SUMMED[number];

export interface OverallTotals extends Record<Summed, number> {
  units: number; losing: number;
  occupancy: number; revPerNight: number; margin: number;
}

export function overallTotals(rows: readonly OverallFigures[]): OverallTotals {
  const t = Object.fromEntries(SUMMED.map(k => [k, rows.reduce((n, r) => n + r[k], 0)])) as Record<Summed, number>;
  return {
    ...t, units: rows.length, losing: rows.filter(r => r.gainLoss < 0).length,
    occupancy: t.days ? (t.nights / t.days) * 100 : 0,
    revPerNight: t.nights ? Math.round(t.revenue / t.nights) : 0,
    margin: t.revenue ? (t.gp / t.revenue) * 100 : 0,
  };
}
