/* The headings of Receipts and payments (owner, 28 Dec 2026: the subtotals of the cash flow the owner already reads, and for
   Rental the categories of its Profit and loss). Pinned: where each kind of account is, by its code, a new one beside those it
   is numbered with; one no code fits, by its section; suppliers and card payments, by the department. The order they print in is
   in moneyInOut.test.ts. */
import { describe, expect, test } from 'vitest';
import { COMPANY, RENTAL, isSomeones, isSuppliers, statementOf, type Money, type Part } from '../src/conts/money-statement';

const at = (code: string | null, over: { section?: string; part?: Part; sen?: number } = {}): string => COMPANY.headingOf({ code, section: '', part: 'renovation', sen: -1, ...over }).heading;
/** Every code under the heading they are to be in. */
const all = (heading: string, codes: string, of = at): void => { for (const code of codes.split(' ')) expect([code, of(code)]).toEqual([code, heading]); };

describe('the headings of receipts and payments', () => {
  test('income: stays, rent, renovation by what its customers paid, cleaning', () => {
    all('revenue/airbnb', '550-0010 550-0020 550-0040 550-0070 550-0100 470-0000 472-0000');
    all('revenue/rent', '550-0060 471-0000 303-0000');
    all('revenue/renovation', '301-0000 302-0000 408-0001 480-0001 481-0001 500-0010 502-0050 504-0000 509-0000');
    all('revenue/cleaning', '570-0000 570-0010');
    all('revenue/other', '305-0000 550-0090');
    all('income', '800-0010 810-0020 550-0080');
  });

  test('costs: of stays, of renovation, of cleaning, and what is neither', () => {
    all('cost/airbnb/purchases', '640-0010 650-0080');
    all('cost/airbnb/utilities', '420-0010 420-0040 650-0010 650-0030 650-0130');
    all('cost/airbnb/upkeep', '650-0040 650-0050 650-0060 650-0110');
    all('cost/airbnb', '651-0000 652-0000');
    all('cost/airbnb/others', '650-0070 650-0090 650-0100 653-0000 660-0010 605-0200');
    all('cost/renovation/fixture', '601-0010 601-0050');
    all('cost/renovation/carpentry', '602-0020');
    all('cost/renovation', '603-0000 620-0000');
    all('cost/renovation/salaries', '606-0010 606-0020');
    all('cost/cleaning', '670-0010 670-0020 670-0030');
    all('cost/other', '601-0070 604-0000 640-0050 650-0120 690-0020 410-0070 320-0000');
  });

  test('staff, expenses, directors, tax', () => {
    all('salary', '410-0010 410-0080 901-S001 904-S001 911-S001 913-S001 915-S001');
    all('wages', '902-S001 903-S001 910-S001 900-S002');
    all('selling/marketing', '901-A002 904-A002 908-S001');
    all('selling/rental', '901-R001 902-R001');
    all('selling', '900-B001 900-I001');
    all('running/office', '901-E002 900-W002 900-P005');
    all('running/transport', '900-T002 900-P003 900-V001');
    all('running/upkeep', '900-U002');
    all('running/staff', '900-S003 900-E001 909-S001');
    all('running/utilities', '901-O001 904-O001');
    all('running', '410-0060');
    all('directors', '903-D002 901-M002');
    all('exceptional', '906-P001');
    all('tax', '430-0000 491-0001 950-0000');
    // Beside each other by their codes' ends, not by the numbers before them.
    expect([at('905-P001', { section: 'EXPENSES' }), at('905-S001'), at('905-D002')]).toEqual(['running', 'salary', 'directors']);
  });

  test("the balance sheet: owners' money, then deposits, assets and loans by which way it went", () => {
    all('owners', '405-0004 405-0005 305-0001');
    all('assets-out', '330-0010 340-0050 350-0000 200-4000 440-0000 490-0000');
    all('loans-out', '100-0000 305-H001 360-0020 405-0001 405-0002 420-1000 450-0010 460-0010 462-0000 495-H001');
    expect([at('330-0010', { sen: 1 }), at('460-0010', { sen: 1 })]).toEqual(['assets-in', 'loans-in']);
  });

  test('one no code here fits, by its section in the chart', () => {
    const by = (section: string, sen = -1) => at('777-0001', { section, sen });
    expect(['SALES', 'SALES ADJUSTMENTS', 'COST OF GOODS SOLD', 'OTHER INCOMES', 'EXPENSES', 'TAXATION'].map((s) => by(s))).toEqual(['revenue/other', 'revenue/other', 'cost/other', 'income', 'running', 'tax']);
    expect([by('CURRENT ASSETS'), by('', 1)]).toEqual(['assets-out', 'assets-in']);
  });

  test('suppliers with no bill to go by, customers with no contract and card payments, by the department', () => {
    const parts: Part[] = ['rental', 'cleaning', 'maintenance', 'renovation', 'company'];
    const suppliers = ['cost/airbnb/others', 'cost/cleaning', 'cost/airbnb/upkeep', 'cost/renovation', 'running'];
    for (const code of [null, '400-0000', '405-0000']) expect(parts.map((part) => at(code, { part }))).toEqual(suppliers);
    for (const code of ['300-0000', '326-0000']) expect(parts.map((part) => at(code, { part }))).toEqual(['revenue/airbnb', 'revenue/cleaning', 'revenue/other', 'revenue/renovation', 'revenue/other']);
    expect(['400-0000', '405-0000', '405-0001', '405-0004', '410-0010'].map(isSuppliers)).toEqual([true, true, false, false, false]);
  });

  test("the company's is every department's but Rental's", () => {
    expect([null, 'renovation', 'cleaning', 'company'].map((part) => statementOf(part as Part | null) === COMPANY)).toEqual([true, true, true, true]);
    expect(statementOf('rental')).toBe(RENTAL);
  });

  test("whose money it is counts on a customers' or a suppliers' account, not on a loan's or on income", () => {
    expect(['300-0000', '301-0000', '326-0000', '480-0001', '305-0001', '400-0000'].map(isSomeones)).toEqual([true, true, true, true, true, true]);
    expect(['305-H001', '405-0001', '405-0004', '460-0010', '550-0010', '330-0010'].map(isSomeones)).toEqual([false, false, false, false, false, false]);
  });
});

describe("Rental's own headings", () => {
  const own = (code: string | null, over: Partial<Money> = {}): string => RENTAL.headingOf({ code, section: '', part: 'rental', sen: -1, ...over }).heading;

  test('what the units brought in: stays, rent, and the rent of a unit we only manage', () => {
    all('income', '550-0010 550-0020 550-0060 471-0000 303-0000 405-0004 300-0000 326-0000 470-0000 472-0000', own);
    all('other-income', '800-0010 810-0020 550-0080 550-0090 570-0000 500-0010', own);
  });

  test("the units' own costs, then the owners' part", () => {
    all('deductions/cleaning', '650-0040 670-0010', own);
    all('deductions/utilities', '420-0010 650-0010 650-0030 650-0130', own);
    all('owners', '652-0000 651-0000 405-0005 305-0001', own);
    // Rent passed on to the owner of a unit we only manage; rent paid back to a tenant is less income.
    expect(['550-0060', '405-0004'].map((code) => own(code, { passedOn: true }))).toEqual(['owners', 'owners']);
    expect(own('550-0060')).toBe('income');
    // The company's statement has no such place: it goes by the account.
    expect(COMPANY.headingOf({ code: '550-0060', section: '', part: 'rental', sen: -1, passedOn: true }).heading).toBe('revenue/rent');
  });

  test("the department's own expenses, a supplier with no bill to go by among them", () => {
    all('expenses/airbnb', '640-0010 650-0050 650-0100 650-0120 653-0000 660-0010 690-0020 410-0070 320-0000 400-0000 405-0000', own);
    expect(own(null)).toBe('expenses/airbnb');
    all('expenses/renovation/fixture', '601-0010', own);
    all('expenses/renovation', '603-0000', own);
    all('expenses/salary', '410-0010 901-S001', own);
    all('expenses/wages', '902-S001', own);
    all('expenses/selling/marketing', '901-A002', own);
    all('expenses/selling/rental', '901-R001', own);
    all('expenses/running/office', '900-W002', own);
    all('expenses/directors', '903-D002', own);
    all('expenses/exceptional', '906-P001', own);
    all('expenses/tax', '430-0000 950-0000', own);
  });

  test('deposits, assets and loans, and one no code here fits, as on the company’s', () => {
    all('assets-out', '330-0010 340-0050 200-4000', own);
    all('loans-out', '305-H001 405-0001 460-0010', own);
    expect([own('330-0010', { sen: 1 }), own('460-0010', { sen: 1 })]).toEqual(['assets-in', 'loans-in']);
    const by = (section: string): string => own('777-0001', { section });
    expect(['SALES', 'OTHER INCOMES', 'COST OF GOODS SOLD', 'EXPENSES', 'TAXATION', 'CURRENT ASSETS'].map(by)).toEqual(['other-income', 'other-income', 'expenses/airbnb', 'expenses/running', 'expenses/tax', 'assets-out']);
  });
});
