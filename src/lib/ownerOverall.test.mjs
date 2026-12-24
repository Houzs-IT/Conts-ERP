import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overallFigures, overallTotals, stayCalc } from './ownerOverall.ts';

const row = (contract, revenue, cleaning, utilities, additional, misc, ownerPct, ltGrr, o2, nights = 0, days = 30) =>
  overallFigures({ contract, revenue, cleaning, utilities, additional, misc, ownerPct, ltGrr, o2, nights, days });

const fig = (contract, revenue, deductions, ownerPct, agentPct, ltGrr) =>
  overallFigures({ contract, revenue, cleaning: deductions, utilities: 0, additional: 0, misc: 0, electricity: 0, water: 0, internet: 0, sewerage: 0, ownerPct, agentPct, ltGrr, o2: 0, nights: 0, days: 31 });

test('agent is GP x agent % on a share, even under a guarantee top-up', () => {
  const r = fig('PS', 335886, 146947, 80, 10, 220000);
  assert.equal(r.gp, 188939);
  assert.equal(r.gainLoss, -31061);
  assert.equal(r.agent, 18894);
  assert.equal(r.company, -49955);
});

test('agent is 0 on LT whatever its agent %', () => {
  const r = fig('LT', 431413, 116705, 0, 10, 500000);
  assert.equal(r.agent, 0);
  assert.equal(r.company, r.gainLoss);
});

test('agent and company on a negative GP', () => {
  const r = fig('PS', 10000, 20000, 80, 10, 0);
  assert.equal(r.gp, -10000);
  assert.equal(r.agent, 0);
  assert.equal(r.company, -10000);
  assert.equal(r.agent + r.company, r.gainLoss);
});

test('agent and company add up across units', () => {
  const t = overallTotals([fig('PS', 335886, 146947, 80, 10, 220000), fig('PS', 300000, 0, 70, 10, 0)]);
  assert.equal(t.agent, 18894 + 30000);
  assert.equal(t.agent + t.company, t.gainLoss);
});

test('LT: owner base is the fixed rent, owner % unused', () => {
  const r = row('LT', 431413, 72000, 44705, 0, 0, 0, 500000, 0, 22);
  assert.equal(r.deductions, 116705);
  assert.equal(r.gp, 314708);
  assert.equal(r.o1, 0);
  assert.equal(r.ownerBase, 500000);
  assert.equal(r.payout, 500000);
  assert.equal(r.gainLoss, -185292);
  assert.equal(r.breakEven, 616705);
});

test('PS where O1 is above GRR: owner base is O1', () => {
  const r = row('PS', 617807, 85800, 72643, 0, 0, 80, 310000, 0);
  assert.equal(r.gp, 459364);
  assert.equal(r.o1, 367491);
  assert.equal(r.ownerBase, 367491);
  assert.equal(r.payout, 367491);
  assert.equal(r.gainLoss, 91873);
});

test('PS where GRR is above O1: owner base is GRR', () => {
  const r = row('PS', 340953, 69800, 47545, 0, 7667, 80, 220000, 0);
  assert.equal(r.deductions, 125012);
  assert.equal(r.gp, 215941);
  assert.equal(r.o1, 172753);
  assert.equal(r.ownerBase, 220000);
  assert.equal(r.payout, 220000);
  assert.equal(r.gainLoss, -4059);
});

test('O2 changes the payout but not gain/loss', () => {
  const r = row('PS', 517726, 24000, 65375, 0, 0, 70, 250000, 65375);
  assert.equal(r.o1, 299846);
  assert.equal(r.ownerBase, 299846);
  assert.equal(r.payout, 365221);
  assert.equal(r.gainLoss, 128505);
});

test("the company's share of a late change from a locked month counts in gain/loss, not in GP or the payout (part 2b, choice A)", () => {
  const base = { contract: 'PS', revenue: 600000, cleaning: 100000, utilities: 0, additional: 0, misc: 0, electricity: 0, water: 0, internet: 0, sewerage: 0,
    ownerPct: 75, ltGrr: 0, o2: 7500, nights: 10, days: 30 };
  const a = overallFigures(base), b = overallFigures({ ...base, late: 2500 });
  assert.equal(a.late, 0);
  assert.equal(b.late, 2500);
  assert.equal(b.gainLoss - a.gainLoss, 2500);
  assert.equal(b.gp, a.gp);
  assert.equal(b.payout, a.payout);
  assert.equal(overallTotals([a, b]).late, 2500);
});

test('nights, rev/night, margin, and empty months', () => {
  const r = row('PS', 600000, 100000, 0, 0, 0, 70, 0, 0, 15, 30);
  assert.equal(r.occupancy, 50);
  assert.equal(r.revPerNight, 40000);
  assert.equal(r.margin, (500000 / 600000) * 100);
  const vacant = row('LT', 0, 0, 18590, 0, 0, 0, 290000, 0, 0, 30);
  assert.equal(vacant.revPerNight, 0);
  assert.equal(vacant.margin, 0);
  assert.equal(vacant.gainLoss, -308590);
});

test('totals add up and weight occupancy by nights', () => {
  const a = row('PS', 100000, 0, 0, 0, 0, 50, 0, 1000, 30, 30);
  const b = row('LT', 0, 0, 5000, 0, 0, 0, 20000, 0, 0, 30);
  const t = overallTotals([a, b]);
  assert.equal(t.revenue, 100000);
  assert.equal(t.payout, 50000 + 1000 + 20000);
  assert.equal(t.gainLoss, 50000 - 25000);
  assert.equal(t.losing, 1);
  assert.equal(t.occupancy, 50);
  assert.equal(overallTotals([]).occupancy, 0);
});

test('a showroom or warehouse is listed as Own use: its owner paid the rent, what is left the company\'s cost (chew, 1 Dec 2026)', async () => {
  const { GROUP_NAME, OWNER_BASE_NAME, REPORT_GROUPS, reportWords } = await import('./ownerOverall.ts');
  assert.ok(REPORT_GROUPS.includes('OWN'));
  assert.ok(REPORT_GROUPS.indexOf('OWN') < REPORT_GROUPS.indexOf('NONE'));
  assert.equal(GROUP_NAME.OWN, 'Own use');
  assert.equal(OWNER_BASE_NAME.OWN, 'Rent to owner');
  const w = reportWords('OWN');
  assert.equal(w.income, 'Income');
  assert.equal(w.company, 'Own use cost');
  const own = row('LT', 0, 0, 12_965, 0, 0, 0, 170_000, 0);
  assert.equal(own.payout, 170_000);
  assert.equal(own.gainLoss, -182_965);
});

test('listing management: the owner base is the owner\'s part of the rent, the rest is ours', async () => {
  const { OWNER_BASE_NAME, reportWords } = await import('./ownerOverall.ts');
  assert.equal(OWNER_BASE_NAME.MANAGE, "Owner's part of the rent");
  assert.equal(reportWords('MANAGE').income, 'Rental Income');
  const ours = row('LT', 400_000, 0, 9_000, 0, 0, 0, 371_000, 0, 0, 0);
  assert.equal(ours.payout, 371_000);
  assert.equal(ours.gainLoss, 20_000);
  assert.equal(ours.occupancy, 0);
  const theirs = row('LT', 30_000, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  assert.equal(theirs.payout, 0);
  assert.equal(theirs.gainLoss, 30_000);
  const withAgent = overallFigures({ ...ours, agentSen: 8_000 });
  assert.equal(withAgent.agent, 8_000);
  assert.equal(withAgent.company, 12_000);
  assert.equal(overallTotals([row('PS', 100_000, 0, 0, 0, 0, 50, 0, 0, 15, 30), ours]).occupancy, 50);
});

const money = (sen) => `RM ${(sen / 100).toFixed(2)}`;

test('a cut stay shows its whole amount times its nights in the month over all its nights', () => {
  assert.equal(stayCalc([{ amount: 41_457, nights: 1, of: 3 }], money), 'RM 414.57 × 1/3 nights');
  assert.equal(stayCalc([{ amount: 101_182, nights: 7, of: 8 }], money), 'RM 1011.82 × 7/8 nights');
});

test('a stay paid in monthly instalments shows each instalment it takes from', () => {
  assert.equal(stayCalc([{ amount: 300_000, nights: 10, of: 30 }, { amount: 1_234_500, nights: 21, of: 31 }], money),
    'RM 3000.00 × 10/30 nights + RM 12345.00 × 21/31 nights');
});

test('a one-night piece says night', () => {
  assert.equal(stayCalc([{ amount: 9_000, nights: 1, of: 1 }], money), 'RM 90.00 × 1/1 night');
});

test('PS YGRR: the top-up makes Owner payout the statement\'s net payout, and comes off the operator share', () => {
  const base = { contract: 'PS', revenue: 52_654, cleaning: 13_000, utilities: 67, additional: 0, misc: 0, electricity: 0, water: 67, internet: 0, sewerage: 0,
    ownerPct: 80, ltGrr: 0, o2: -6_953, nights: 0, days: 30, operatorRounds: true };
  const none = overallFigures(base);
  assert.equal(none.topUp, 0);
  assert.equal(none.payout, 24_717);
  const topped = overallFigures({ ...base, topUp: 33_330 });
  assert.equal(topped.ownerBase, 31_670);
  assert.equal(topped.payout, 58_047);
  assert.equal(topped.gainLoss, 39_587 - 31_670 - 33_330);
  assert.equal(overallTotals([none, topped]).topUp, 33_330);
});

test('PS YGRR: the operator\'s share is rounded, the owner has the rest', () => {
  const base = { contract: 'PS', revenue: 748_117, cleaning: 99_000, utilities: 81_967, additional: 10_000, misc: 0, electricity: 0, water: 0, internet: 0, sewerage: 0,
    ownerPct: 75, ltGrr: 0, o2: 0, nights: 0, days: 30 };
  assert.equal(overallFigures(base).o1, 417_863);
  assert.equal(overallFigures({ ...base, operatorRounds: true }).o1, 417_862);
});
