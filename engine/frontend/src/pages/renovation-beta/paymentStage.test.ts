import { describe, expect, it } from "vitest";
import { instalmentState, paymentStage, paymentStageLabel } from "../../vendor/shared/renovation-payment-stage";
import type { BetaInstalment } from "./renovationBetaApi";
import { paymentCard, paymentStrip } from "./renovationBetaModel";

/* Walk W2-15 (26 Dec 2026), card M9: RN-2611-913's list said "Pending 2nd payment - RM 1,525.00 to collect" while its
   page said "0 of 4 received" with the 1st payment "Pending confirmation - RM 240.00 recorded, finance to confirm".
   The list's pill (backend betaBoard.ts paymentLabel) and the page's cards (paymentCard) now read one rule,
   vendor/shared/renovation-payment-stage.ts, kept byte-identical to the backend copy by the canonical test. */

const inst = (seq: number, o: Partial<BetaInstalment> = {}): BetaInstalment => ({
  seq, label: `${["1st", "2nd", "3rd", "4th"][seq - 1]} payment`, amountSen: 60_000, paidSen: 0, status: "not_billed", stageCode: null, trigger: "stage", ...o,
});

/** What the page shows: the cards in order, and the first payment that is neither paid nor part paid. */
function pageStage(instalments: BetaInstalment[]): { seq: number; waitingForFinance: boolean } | null {
  const strip = paymentStrip({ state: "ok", contractSen: 300_000, receivedSen: 0, instalments });
  const cards = (strip?.rows ?? []).map((r) => ({ seq: r.seq, v: paymentCard(r, "design", null) }));
  const at = cards.find((c) => c.v.badge !== "Paid" && c.v.badge !== "Part paid");
  return at ? { seq: at.seq, waitingForFinance: !!at.v.isWaitingForFinance } : null;
}

const WALK = [
  inst(1, { amountSen: 24_000, status: "billed", stageCode: "design", waitingSen: 24_000, stepMoney: "recorded" }),
  inst(2, { status: "billed", stageCode: "ordering" }),
  inst(3, { stageCode: "renovation" }),
  inst(4, { stageCode: "handover" }),
];

describe("which payment a project is at: the list and the page read one rule", () => {
  it("the walk's project: both name the 1st payment, waiting for finance", () => {
    const stage = paymentStage(WALK);
    expect(stage).toEqual({ state: "awaiting_finance", seq: 1 });
    expect(paymentStageLabel(stage!)).toBe("1st payment awaiting finance");
    expect(pageStage(WALK)).toEqual({ seq: 1, waitingForFinance: true });
  });

  it("for every kind of instalment, the page's card waits for finance exactly when the shared rule says so", () => {
    const kinds: BetaInstalment[] = [
      inst(1, { status: "paid", paidSen: 60_000 }),
      inst(1, { status: "billed", stepMoney: "recorded", waitingSen: 60_000, stageCode: "hardware" }),
      inst(1, { status: "billed", stepMoney: "received", paidSen: 59_950, stageCode: "design" }),
      inst(1, { status: "billed", stageCode: "design", waitingSen: 10_000 }),
      inst(1, { status: "billed", stageCode: "hardware", waitingSen: 10_000 }),
      inst(1, { status: "billed", stageCode: null, trigger: "manual", billedBeforeGoLive: true, waitingSen: 10_000 }),
      inst(1, { status: "billed", stageCode: "design" }),
      inst(1, { status: "not_billed", stageCode: null, trigger: "manual" }),
    ];
    for (const k of kinds) {
      const card = paymentCard({ ...k, unlocks: null }, "design", null);
      expect(!!card.isWaitingForFinance, JSON.stringify(k)).toBe(instalmentState(k) === "awaiting_finance");
    }
  });

  it("once finance confirms the 1st, both move on to the 2nd; a bill waiting for money reads Pending", () => {
    const confirmed = [inst(1, { amountSen: 24_000, paidSen: 24_000, status: "paid", stageCode: "design" }), ...WALK.slice(1)];
    expect(paymentStageLabel(paymentStage(confirmed)!)).toBe("Pending 2nd payment");
    expect(pageStage(confirmed)?.seq).toBe(2);
  });
});
