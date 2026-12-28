/* An ordinary sales order turned into a renovation contract. Pinned here, without a database:
     • the order's lines by area, in the order's own area order, each tied to its sales order line and reading as the
       contracts made from a quotation do; the contract comes to the order's total to the sen, discounts included;
     • what AutoCount booked is worked out from what it collected, what the customer still owed at go-live and the balance
       on its advance account, and gives the contract's baseline: the ledger then posts only the difference;
     • an order signed before go-live that AutoCount never booked takes a baseline of 0, so its whole price posts on the
       go-live day;
     • what happens to each payment, and everything that stops the order from being turned.
   The SQL itself runs on a throwaway database in scripts/api-checks/renovation-turn-order.mjs. */
import { describe, expect, test } from 'vitest';
import { lineAmounts } from '../shared/renovation-money';
import {
  autocountFigures, contractPosts, contractSeed, contractSenOf, namesBuilding, namesUnit, NO_AREA_HEADING, paymentStep, sectionsFromOrder, turnPreview, turnProblems,
  type AdvanceFact, type CustomerFact, type OrderLine, type TurnFacts, type TurnInput, type TurnPayment,
} from './renovation-from-order';

const line = (id: string, over: Partial<OrderLine> = {}): OrderLine => ({
  id, lineNo: 1, itemCode: 'RN-WORKS', description: 'Wardrobe', remark: '', uom: 'UNIT', room: 'Living hall',
  qty: 1, unitPriceSen: 100_000, totalSen: 100_000, unitCostSen: 40_000, lineCostSen: 40_000,
  measureMilli: null, measureUom: null, measureRateSen: null, supplierId: 'sup-1', known: true, ...over,
});
const pay = (over: Partial<TurnPayment> = {}): TurnPayment => ({
  id: 'pay-1', paidOn: '2026-11-19', amountSen: 300_000, method: 'transfer', receiptNo: 'TC-HOR-2611-001', confirmed: true,
  jeNo: null, partyCode: null, partyName: null, mergedInto: null, bankMatched: false, monthClosed: false, ...over,
});
const customer = (over: Partial<CustomerFact> = {}): CustomerFact => ({
  code: '302-T900', name: 'MS TANGO (VISTA A-10-5)', control: '302-0000', active: true, usedBy: null, owedSen: 1_800_000, ...over,
});
const advance = (over: Partial<AdvanceFact> = {}): AdvanceFact => ({
  code: '481-V900', name: 'VISTA A-10-5', parent: '481-0007', grandParent: '481-0000', active: true, hasChildren: false, usedBy: null,
  balanceSen: 1_800_000, movedSinceSen: 0, ...over,
});
const facts = (over: Partial<TurnFacts> = {}): TurnFacts => ({
  soDocNo: 'TC-SO-2611-900', soKind: 'STANDARD', status: 'CONFIRMED', soDate: '2026-11-27', version: 4, turned: false,
  customerName: 'MS TANGO', phone: null, email: null, building: 'VISTA', unitNo: 'A-10-5', agent: 'SALES ONE', branding: '',
  projectId: 900, projectName: 'VISTA A-10-5', projectCustomerId: null, account: null,
  brand: { id: 2, name: 'The Conts' }, kind: 'INHOUSE_RENOVATION', control: '302-0000', goLiveDay: '2026-11-17',
  roomSections: ['Living hall'], lines: [line('a', { unitPriceSen: 2_100_000, totalSen: 2_100_000 })],
  instalments: [{ seq: 1, label: 'Deposit', pctBp: 1_000, description: '', stageCode: null, trigger: 'so_confirmed' }, { seq: 2, label: 'Balance', pctBp: 9_000, description: '', stageCode: null, trigger: 'stage_done' }],
  recordedReceivedSen: null, invoices: [], payments: [], customer: null, advance: null, ...over,
});
const plain: TurnInput = { soDocNo: 'TC-SO-2611-900', customerCode: null, advanceAccountCode: null, receivedSen: null };
const chosen: TurnInput = { ...plain, customerCode: '302-T900', advanceAccountCode: '481-V900' };
const none = { customers: [], advances: [] };

describe("the order's lines as the contract holds them", () => {
  test('by area, in the order’s own area order; an area with no line is left out, lines with no area come last', () => {
    const s = sectionsFromOrder(['KITCHEN', 'Balcony', 'Living hall'], [
      line('a', { room: 'Living hall' }), line('b', { room: '' }), line('c', { room: 'Kitchen ' }), line('d', { room: 'living  Hall' }), line('e', { room: 'Store' }),
    ]);
    expect(s.map((x) => [x.heading, x.sortOrder, x.lines.map((l) => l.soItemId)])).toEqual([
      ['KITCHEN', 1, ['c']], ['Living hall', 2, ['a', 'd']], ['Store', 3, ['e']], [NO_AREA_HEADING, 4, ['b']],
    ]);
  });

  test('a line reads by its own remark, else by its product, and keeps its sales order line, unit, cost and supplier', () => {
    const [s] = sectionsFromOrder([], [line('a', { remark: 'Swing door, oak', uom: 'SET' }), line('b', { qty: 3, unitPriceSen: 0, totalSen: 0, supplierId: null })]);
    expect(s!.lines[0]).toMatchObject({ kind: 'ITEM', parentId: null, soItemId: 'a', description: 'Swing door, oak', uom: 'SET', unitCostSen: 40_000, supplierId: 'sup-1', amountOverrideSen: null });
    expect(s!.lines[0]!.remark).toBeUndefined();
    expect(s!.lines[1]).toMatchObject({ soItemId: 'b', description: 'Wardrobe', qty: 3, unitPriceSen: 0, amountOverrideSen: null, supplierId: null });
  });

  test('a discounted line keeps its price and its amount is set: the contract comes to the order’s total', () => {
    const lines = [line('a', { qty: 2, unitPriceSen: 50_050, totalSen: 100_100 }), line('b', { unitPriceSen: 300_000, totalSen: 100_000 }),
      line('c', { measureMilli: 12_500, measureUom: 'FT', measureRateSen: 3_000, unitPriceSen: 37_500, totalSen: 37_500, lineCostSen: 25_000, unitCostSen: 25_000 })];
    const [s] = sectionsFromOrder([], lines);
    expect(s!.lines[0]).toMatchObject({ unitPriceSen: 50_050, amountOverrideSen: null });
    expect(s!.lines[1]).toMatchObject({ unitPriceSen: 300_000, amountOverrideSen: 100_000 });
    expect(s!.lines[2]).toMatchObject({ measureMilli: 12_500, measureUom: 'FT', unitPriceSen: 3_000, unitCostSen: 2_000, amountOverrideSen: null });
    expect(s!.lines.reduce((sum, l) => sum + lineAmounts(l).netSen, 0)).toBe(contractSenOf(lines));
  });
});

describe('what AutoCount had on the job', () => {
  const ac = (over: { received?: number | null; owed?: number; balance?: number; recorded?: number | null } = {}) => autocountFigures(
    { recordedReceivedSen: over.recorded ?? null, customer: customer({ owedSen: over.owed ?? 0 }), advance: advance({ balanceSen: over.balance ?? 0 }) },
    { receivedSen: over.received ?? null },
  );

  test('part invoiced: booked is collected plus still owed, taken to income is that less the advance left', () => {
    const f = ac({ recorded: 200_000, owed: 1_800_000, balance: 1_800_000 });
    expect(f).toEqual({ receivedSen: 200_000, owedSen: 1_800_000, bookedSen: 2_000_000, advanceSen: 1_800_000, incomeSen: 200_000 });
    const seed = contractSeed(f, '2026-11-27', '2026-11-17');
    expect(seed).toEqual({ goliveContractSen: 2_000_000, billedBeforeGoliveSen: 200_000, autocountReceivedSen: 200_000 });
    /* The order is 1,000.00 more than AutoCount booked: only that posts. */
    expect(contractPosts(2_100_000, seed, '2026-11-27', '2026-11-17')).toEqual({ how: 'difference', amountSen: 100_000, date: '2026-11-27' });
    expect(contractPosts(2_000_000, seed, '2026-11-27', '2026-11-17').how).toBe('nothing');
  });

  test('the figure given now is used before the one finance recorded on the order', () => {
    expect(ac({ recorded: 200_000, received: 250_000, owed: 1_750_000 })?.receivedSen).toBe(250_000);
    expect(ac({ recorded: 200_000, received: 0, owed: 100 })?.receivedSen).toBe(0);
  });

  test('a customer paid ahead owes less than nothing: the credit comes off what AutoCount collected', () => {
    expect(ac({ received: 3_330_000, owed: -180_000, balance: 157_500 })).toMatchObject({ bookedSen: 3_150_000, incomeSen: 2_992_500 });
  });

  test('only a deposit: the contract was never booked, so it signs whole and keeps what was collected', () => {
    const f = ac({ recorded: 100_000, owed: -100_000 });
    expect(f?.bookedSen).toBe(0);
    const seed = contractSeed(f, '2026-11-27', '2026-11-17');
    expect(seed).toEqual({ goliveContractSen: null, billedBeforeGoliveSen: 0, autocountReceivedSen: 100_000 });
    expect(contractPosts(2_100_000, seed, '2026-11-27', '2026-11-17')).toEqual({ how: 'signed', amountSen: 2_100_000, date: '2026-11-27' });
  });

  test('nothing in AutoCount: signed on its own date, or whole on the go-live day when the order is older than it', () => {
    expect(ac()).toBeNull();
    expect(contractSeed(null, '2026-11-27', '2026-11-17').goliveContractSen).toBeNull();
    const early = contractSeed(null, '2026-11-09', '2026-11-17');
    expect(early).toEqual({ goliveContractSen: 0, billedBeforeGoliveSen: 0, autocountReceivedSen: null });
    expect(contractPosts(2_100_000, early, '2026-11-09', '2026-11-17')).toEqual({ how: 'difference', amountSen: 2_100_000, date: '2026-11-17' });
    expect(contractSeed(null, '2026-11-09', null).goliveContractSen).toBeNull();
  });
});

describe('what happens to a payment', () => {
  test('on the contract’s customer it stays; on another, or on an account about to be opened, it moves', () => {
    expect(paymentStep(pay({ jeNo: 'JE-1', partyCode: '302-T900' }), '302-T900')).toBe('kept');
    expect(paymentStep(pay({ jeNo: 'JE-1', partyCode: '302-L900' }), '302-T900')).toBe('move');
    expect(paymentStep(pay({ jeNo: 'JE-1', partyCode: '302-L900' }), null)).toBe('move');
  });
  test('its customer was merged since: into the contract’s it is there already, into another one finance sorts it out', () => {
    const merged = pay({ jeNo: 'JE-1', partyCode: '302-L900', mergedInto: '302-T900' });
    expect(paymentStep(merged, '302-T900')).toBe('kept');
    expect(paymentStep(merged, '302-X900')).toBe('move');
    expect(turnProblems(facts({ payments: [merged] }), plain)).toEqual([
      'The payment of RM 3,000.00 on 2026-11-19 was booked on 302-L900, since merged into 302-T900: leave this one to finance.',
    ]);
  });
  test('never booked: booked when finance confirmed it, else it waits', () => {
    expect(paymentStep(pay(), null)).toBe('book');
    expect(paymentStep(pay({ confirmed: false }), null)).toBe('waiting');
  });
});

describe('what stops the order', () => {
  const said = (f: Partial<TurnFacts>, input: TurnInput = plain) => turnProblems(facts(f), input).join(' | ');

  test('a confirmed order with its project, price and terms has nothing against it', () => {
    expect(turnProblems(facts(), plain)).toEqual([]);
    expect(turnProblems(facts({ recordedReceivedSen: 200_000, customer: customer(), advance: advance() }), chosen)).toEqual([]);
  });

  test('a contract, a draft, no project, no brand, no price, no payment terms, an unknown product', () => {
    expect(said({ soKind: 'RENOVATION', status: 'RENO_CONFIRMED' })).toMatch(/already a renovation contract/);
    expect(said({ status: 'DRAFT' })).toMatch(/is draft: only a confirmed order/);
    expect(said({ projectId: null, brand: null })).toBe('Link TC-SO-2611-900 to its project first.');
    expect(said({ brand: null })).toMatch(/Choose the brand on the project first/);
    expect(said({ lines: [line('a', { unitPriceSen: 0, totalSen: 0 })] })).toMatch(/no price yet/);
    expect(said({ instalments: [] })).toMatch(/Set the payment terms/);
    expect(said({ lines: [line('a'), line('b', { itemCode: 'GONE', known: false }), line('c', { itemCode: 'GONE', known: false })] })).toBe('Products not in the catalog: GONE.');
  });

  test('invoiced already, money moved from another order, a payment in a closed bank month, no control mapped', () => {
    expect(said({ invoices: ['TC-SI-2612-900'] })).toMatch(/already has an invoice \(TC-SI-2612-900\)/);
    expect(said({ payments: [pay({ method: 'converted' })] })).toMatch(/money moved from another order/);
    const closed = pay({ jeNo: 'JE-1', partyCode: '302-L900', monthClosed: true });
    expect(said({ payments: [closed] })).toMatch(/payment of RM 3,000\.00 on 2026-11-19 is on another customer and its bank month is closed/);
    expect(said({ payments: [{ ...closed, partyCode: '302-T900' }], recordedReceivedSen: 200_000, customer: customer(), advance: advance() }, chosen)).toBe('');
    expect(said({ control: null })).toMatch(/No customer control account is mapped/);
  });

  test('a customer account that is not there, switched off, of another kind or on another order', () => {
    const only = { ...plain, customerCode: '302-T900' };
    const at = (over: Partial<CustomerFact>) => said({ customer: customer({ owedSen: 0, ...over }) }, only);
    expect(said({}, only)).toMatch(/302-T900 is not a customer/);
    expect(at({ active: false })).toMatch(/switched off/);
    expect(at({ control: '301-0000' })).toMatch(/under 301-0000, not 302-0000/);
    expect(at({ usedBy: 'TC-SO-2611-901' })).toMatch(/already on TC-SO-2611-901/);
    expect(at({})).toBe('');
  });

  test('an advance account that is not there, of the other brand, a group, switched off, taken, or moved since go-live', () => {
    const only = { ...plain, advanceAccountCode: '481-V900' };
    const at = (over: Partial<AdvanceFact>) => said({ advance: advance({ balanceSen: 0, ...over }) }, only);
    expect(said({}, only)).toMatch(/481-V900 is not in the chart/);
    expect(at({ parent: '480-0007', grandParent: '480-0000' })).toMatch(/not a sub-account of 481-0000/);
    expect(at({ hasChildren: true })).toMatch(/has sub-accounts/);
    expect(at({ active: false })).toMatch(/deactivated/);
    expect(at({ usedBy: 'TC-SO-2611-901' })).toMatch(/already the advance account of TC-SO-2611-901/);
    expect(at({ movedSinceSen: 5_000 })).toMatch(/moved by RM 50\.00 since go-live/);
    expect(at({ parent: '481-0000', grandParent: '' })).toBe('');
  });

  test('AutoCount’s figures that do not hold together', () => {
    expect(said({ recordedReceivedSen: 200_000 })).toMatch(/collected RM 2,000\.00 on this job: choose the customer account/);
    expect(said({ customer: customer({ owedSen: -180_000 }) }, { ...plain, customerCode: '302-T900' })).toMatch(/had paid RM 1,800\.00 ahead at go-live: fill in what AutoCount collected/);
    expect(said({ recordedReceivedSen: 200_000, customer: customer() }, { ...plain, customerCode: '302-T900' })).toMatch(/AutoCount booked RM 20,000\.00 for this job: choose its advance account/);
    expect(said({ recordedReceivedSen: 200_000, customer: customer(), advance: advance({ balanceSen: 2_500_000 }) }, chosen)).toMatch(/held RM 25,000\.00 at go-live, which does not fit the RM 20,000\.00/);
    expect(said({ advance: advance() }, { ...plain, advanceAccountCode: '481-V900' })).toMatch(/does not fit/);
    expect(said({}, { ...plain, receivedSen: -1 })).toMatch(/plain RM figure/);
  });
});

describe('the preview', () => {
  test('a job AutoCount never had: both accounts are opened, the whole contract signs, its payments are told', () => {
    const p = turnPreview(facts({ payments: [pay(), pay({ id: 'p2', confirmed: false }), pay({ id: 'p3', jeNo: 'JE-1', partyCode: '302-L900', partyName: 'MR LIM (VISTA B-1-1)' })], account: { code: '302-L900', name: 'MR LIM (VISTA B-1-1)' } }), plain, none);
    expect(p).toMatchObject({
      contractSen: 2_100_000, customer: { code: null, name: 'MS TANGO (VISTA A-10-5)' }, advance: { code: null, name: 'VISTA A-10-5' },
      control: '302-0000', advanceParent: '481-0000',
      account: { code: '302-L900' }, autocount: null, posts: { how: 'signed', amountSen: 2_100_000, date: '2026-11-27' }, problems: [], version: 4,
    });
    expect(p.payments.map((x) => x.step)).toEqual(['book', 'waiting', 'move']);
    expect(p.areas).toEqual([{ heading: 'Living hall', lines: 1 }]);
  });

  test('a job AutoCount booked: its figures, and only the difference posts', () => {
    const p = turnPreview(facts({ recordedReceivedSen: 200_000, customer: customer(), advance: advance() }), chosen, none);
    expect(p).toMatchObject({ customer: { code: '302-T900', name: 'MS TANGO (VISTA A-10-5)' }, advance: { code: '481-V900', name: 'VISTA A-10-5' },
      autocount: { bookedSen: 2_000_000, incomeSen: 200_000 }, posts: { how: 'difference', amountSen: 100_000 }, problems: [] });
  });

  test('turned already: nothing against it, its own account holds its payments, and the contract is not posted from here', () => {
    const p = turnPreview(facts({ turned: true, soKind: 'RENOVATION', status: 'RENO_CONFIRMED', account: { code: '302-T901', name: 'MS TANGO (VISTA A-10-5)' },
      payments: [pay({ jeNo: 'JE-1', partyCode: '302-T901' }), pay({ id: 'p2', jeNo: 'JE-2', partyCode: '302-L900' })] }), plain, none);
    expect(p.problems).toEqual([]);
    expect(p.posts).toBeNull();
    expect(p.payments.map((x) => x.step)).toEqual(['kept', 'move']);
    expect(turnProblems(facts({ turned: true, soKind: 'RENOVATION', status: 'CANCELLED' }), plain)).toEqual(['TC-SO-2611-900 is cancelled.']);
  });
});

test('an account names a unit only by its whole number', () => {
  expect(namesUnit('MS TANGO (VISTA A-10-5)', 'A-10-5')).toBe(true);
  expect(namesUnit('vista a-10-5', 'A-10-5')).toBe(true);
  expect(namesUnit('VISTA A-10-50', 'A-10-5')).toBe(false);
  expect(namesUnit('VISTA BA-10-5', 'A-10-5')).toBe(false);
  expect(namesUnit('VISTA A-10-50, A-10-5', 'A-10-5')).toBe(true);
  expect(namesUnit('VISTA', '')).toBe(false);
});

test('unit numbers repeat between buildings: the name must carry the building too, as AutoCount shortens it', () => {
  expect(namesBuilding('MS TANGO (VISTA A-10-5)', 'VISTA')).toBe(true);
  expect(namesBuilding('VISTA A-10-5', 'Vista KL')).toBe(true);
  expect(namesBuilding('VISTA10 A-10-5', 'VISTA 10')).toBe(true);
  expect(namesBuilding('MS TANGO (LOFT 8 A-10-5)', 'loft 8')).toBe(true);
  expect(namesBuilding('ORCHARD A-10-5', 'VISTA')).toBe(false);
  expect(namesBuilding('THE ORCHARD A-10-5', 'THE VISTA')).toBe(false);
  expect(namesBuilding('ORCHARD A-10-5', '')).toBe(true);
});
