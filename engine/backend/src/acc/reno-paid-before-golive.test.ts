/* A renovation contract AutoCount had before go-live: how much of it counts as billed, and what was paid on it there.
     • the income AutoCount had taken is the figure given, 0 included (booked whole, none of it taken yet);
     • blank is a contract nobody gave a figure for: the whole contract AutoCount booked, so it is never billed again;
     • with none of it billed, what the customer paid in AutoCount still counts;
     • what was paid beyond what AutoCount had billed is left for the instalments billed here;
     • worked out from the customer's account it stops at the contract, as the contract's own page counts it;
     • the part of the customer's opening credit its contracts count is never more than the credit, nor more than they
       count beyond what was paid on AutoCount's invoices. */
import { describe, expect, it } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { nextInstalmentOffer } from './receipt-confirm';
import { billedBeforeGoLiveOf, goLiveMoneyOf, openingCreditCounted, paidBeforeGoLiveOf, type PreGoLiveContract } from './reno-paid-before-golive';

const CO = 1;
const SO = 'TC-SO-2608-900';
const RM = (n: number): number => Math.round(n * 100);

/** A contract of RM 20,000 on 30/30/35/5 that AutoCount booked whole. Its customer still owed RM 15,000 at go-live and has
    paid `since` here, confirmed. */
function world(billedBeforeSen: number | null, since: number) {
  const contract: Row = { so_doc_no: SO, company_id: CO, golive_contract_sen: RM(20_000), billed_before_golive_sen: billedBeforeSen, autocount_received_sen: null };
  return fakeSb({
    mfg_sales_orders: [{ company_id: CO, doc_no: SO, so_kind: 'RENOVATION', status: 'RENO_CONFIRMED', debtor_code: '301-T900', so_date: '2026-08-05', local_total_sen: RM(20_000) }],
    mfg_sales_order_items: [{ company_id: CO, doc_no: SO, total_sen: RM(20_000), cancelled: false }],
    reno_doc_instalments: [3000, 3000, 3500, 500].map((pct_bp, i) => ({ id: `i${i + 1}`, so_doc_no: SO, seq: i + 1, label: `Payment ${i + 1}`, pct_bp })),
    reno_instalment_bills: [], reno_contract_credits: [], customer_credits: [], sales_invoice_payments: [], acc_credit_notes: [],
    sales_invoices: [{ id: 'open-1', company_id: CO, debtor_code: '301-T900', opening_balance: true, so_doc_no: null, status: 'SENT', total_sen: RM(15_000) }],
    reno_so_contracts: [contract],
    mfg_sales_order_payments: [{ id: 'pay-1', company_id: CO, so_doc_no: SO }],
    acc_official_receipts: [{ company_id: CO, payment_source: 'SOPAY', payment_id: 'pay-1', status: 'FORMAL', amount_sen: since }],
  });
}

describe('billedBeforeGoLiveOf', () => {
  it('the figure given is the answer, and 0 is a figure', () => {
    expect(billedBeforeGoLiveOf({ billed_before_golive_sen: 600_000, golive_contract_sen: 2_000_000 })).toBe(600_000);
    expect(billedBeforeGoLiveOf({ billed_before_golive_sen: '600000', golive_contract_sen: '2000000' })).toBe(600_000);
    expect(billedBeforeGoLiveOf({ billed_before_golive_sen: 0, golive_contract_sen: 2_000_000 })).toBe(0);
  });
  it('blank is the whole contract AutoCount booked; a contract it never had is 0', () => {
    expect(billedBeforeGoLiveOf({ billed_before_golive_sen: null, golive_contract_sen: 2_000_000 })).toBe(2_000_000);
    expect(billedBeforeGoLiveOf({ billed_before_golive_sen: 0, golive_contract_sen: null })).toBe(0);
    expect(billedBeforeGoLiveOf({ billed_before_golive_sen: null, golive_contract_sen: null })).toBe(0);
    expect(billedBeforeGoLiveOf(null)).toBe(0);
  });
});

describe('a contract AutoCount booked whole, its customer having paid RM 5,000 of it there', () => {
  it('counts the RM 5,000 whatever AutoCount had taken to income', async () => {
    for (const billed of [0, RM(6_000), null]) {
      expect((await paidBeforeGoLiveOf(world(billed, 0), CO, [SO])).get(SO)).toBe(RM(5_000));
    }
  });
  it('none of it taken to income: once money is confirmed the receipt offers the 1st payment, whole', async () => {
    expect(await nextInstalmentOffer(world(0, RM(1_000)), CO, SO)).toMatchObject({ seq: 1, amountSen: RM(6_000), receivedSen: RM(6_000), billedSen: 0 });
  });
  it('part of it taken: the offer carries on after that part', async () => {
    expect(await nextInstalmentOffer(world(RM(7_000), RM(4_000)), CO, SO)).toMatchObject({ seq: 2, amountSen: RM(5_000), receivedSen: RM(9_000), billedSen: RM(7_000) });
  });
  it('leaves what AutoCount had not billed for the instalments billed here, or says how much of its part was not paid', async () => {
    const at = async (billed: number | null) => (await goLiveMoneyOf(world(billed, 0), CO, [SO])).get(SO);
    expect(await at(0)).toEqual({ paidSen: RM(5_000), billedSen: 0, aheadSen: RM(5_000) });
    expect(await at(RM(2_000))).toEqual({ paidSen: RM(5_000), billedSen: RM(2_000), aheadSen: RM(3_000) });
    expect(await at(RM(6_000))).toEqual({ paidSen: RM(5_000), billedSen: RM(6_000), aheadSen: -RM(1_000) });
    expect(await at(null)).toEqual({ paidSen: RM(5_000), billedSen: RM(20_000), aheadSen: -RM(15_000) });
  });
  it('stops at the contract when a VO since took work off it, or at what AutoCount had taken to income', async () => {
    const at = async (billed: number) => {
      const sb = world(billed, 0);
      sb.tables.mfg_sales_orders[0].local_total_sen = RM(4_000);
      return (await goLiveMoneyOf(sb, CO, [SO])).get(SO);
    };
    expect(await at(0)).toEqual({ paidSen: RM(4_000), billedSen: 0, aheadSen: RM(4_000) });
    expect(await at(RM(4_600))).toEqual({ paidSen: RM(4_600), billedSen: RM(4_600), aheadSen: 0 });
  });
  it('no figure given: it is billed whole, so nothing is offered', async () => {
    expect(await nextInstalmentOffer(world(null, RM(15_000)), CO, SO)).toBeNull();
    expect(await nextInstalmentOffer(world(null, RM(15_500)), CO, SO)).toBeNull();
  });
});

describe('openingCreditCounted: the part of an opening credit the contracts count as paid already', () => {
  const contract = (over: Partial<PreGoLiveContract> = {}): PreGoLiveContract =>
    ({ soDocNo: SO, debtorCode: '301-T900', soDate: '2026-08-05', billedBeforeGoLiveSen: RM(10_000), contractSen: RM(10_000), autocountReceivedSen: null, ...over });

  it('paid towards what AutoCount had invoiced: all of it', () => {
    expect(openingCreditCounted([contract()], RM(10_000), RM(9_500))).toBe(RM(9_500));
  });
  it('paid ahead of a VO AutoCount never invoiced: up to the VO, and the rest is still a credit', () => {
    expect(openingCreditCounted([contract({ contractSen: RM(12_000) })], 0, RM(700))).toBe(RM(700));
    expect(openingCreditCounted([contract({ contractSen: RM(12_000) })], 0, RM(2_600))).toBe(RM(2_000));
    expect(openingCreditCounted([contract()], 0, RM(700))).toBe(0);
  });
  it('a VO since took work off: up to the contract, or to what AutoCount had taken to income of it', () => {
    expect(openingCreditCounted([contract({ contractSen: RM(7_500) })], RM(10_000), RM(10_000))).toBe(RM(7_500));
    expect(openingCreditCounted([contract({ contractSen: RM(7_500), incomeSen: RM(9_000) })], RM(10_000), RM(10_000))).toBe(RM(9_000));
  });
  it("given AutoCount's own collection: only what it holds beyond what was paid on the invoices", () => {
    expect(openingCreditCounted([contract({ autocountReceivedSen: RM(10_000) })], 0, RM(2_000))).toBe(0);
    expect(openingCreditCounted([contract({ autocountReceivedSen: RM(10_500) })], 0, RM(2_000))).toBe(RM(500));
    expect(openingCreditCounted([contract({ autocountReceivedSen: RM(6_000) })], RM(4_000), RM(2_000))).toBe(0);
    expect(openingCreditCounted([contract({ autocountReceivedSen: RM(11_800) })], 0, RM(1_800))).toBe(RM(1_800));
    expect(openingCreditCounted([contract({ billedBeforeGoLiveSen: 0, autocountReceivedSen: RM(1_000) })], 0, RM(1_000))).toBe(RM(1_000));
    expect(openingCreditCounted([contract({ billedBeforeGoLiveSen: 0, autocountReceivedSen: RM(1_000) })], 0, RM(1_500))).toBe(RM(1_000));
  });
  it('two contracts of one customer count it once between them', () => {
    const two = [contract(), contract({ soDocNo: 'TC-SO-2609-901', soDate: '2026-09-02', billedBeforeGoLiveSen: RM(4_000), contractSen: RM(4_000) })];
    expect(openingCreditCounted(two, RM(14_000), RM(12_000))).toBe(RM(12_000));
    expect(openingCreditCounted(two, RM(3_000), RM(5_000))).toBe(RM(3_000));
  });
  it('no contract AutoCount had, or no credit: none', () => {
    expect(openingCreditCounted([], RM(10_000), RM(9_500))).toBe(0);
    expect(openingCreditCounted([contract()], RM(10_000), 0)).toBe(0);
  });
});
