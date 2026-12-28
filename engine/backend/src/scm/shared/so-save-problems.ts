import { REQUIRED_VARIANT_AXES_BY_CATEGORY } from './so-variant-rule';
import {
  meetsDepositGate,
  processingDateThresholdFor,
  proceedGateFailures,
  type ProceedGateCondition,
} from './order-rules';
import { soDatePairRefusal } from './so-processing-date';
import { fmtSen } from './format';

export type SaveProblem = { code: string; message: string; line?: string; field?: string };

export type VariantOffenderLike = {
  itemCode: string;
  group: string;
  missing: readonly string[];
};

export type ColourKivOffenderLike = {
  itemCode: string;
  fabricLabel?: string;
};

const axisLabel = (group: string, key: string): string => {
  const axes = REQUIRED_VARIANT_AXES_BY_CATEGORY[(group ?? '').toLowerCase()] ?? [];
  return axes.find((a) => a.key === key)?.label ?? key;
};

type GateAct = 'processing_date' | 'proceed';

const ACT_CLAUSE: Record<GateAct, string> = {
  processing_date: 'before a Processing Date can be set',
  proceed: 'before this order can be proceeded',
};

const CONDITION_SUBJECT: Record<Exclude<ProceedGateCondition, 'deposit'>, { subject: string; field: string }> = {
  customer_name: { subject: 'Customer name is required',            field: 'Customer' },
  address:       { subject: 'Delivery address line 1 is required',  field: 'Address' },
  postcode:      { subject: 'Delivery postcode is required',        field: 'Postcode' },
  delivery_date: { subject: 'A delivery date is required',          field: 'Delivery date' },
};

const completenessProblem = (
  cond: Exclude<ProceedGateCondition, 'deposit'>,
  act: GateAct,
): SaveProblem => ({
  code: 'processing_date_incomplete',
  message: `${CONDITION_SUBJECT[cond].subject} ${ACT_CLAUSE[act]}`,
  field: CONDITION_SUBJECT[cond].field,
});

const depositProblem = (
  paidSen: number,
  totalSen: number,
  companyCode: string | null | undefined,
  act: GateAct,
): SaveProblem | null => {
  if (meetsDepositGate(paidSen, totalSen, companyCode)) return null;
  const threshold = processingDateThresholdFor(companyCode);
  const pct = Math.round(threshold * 100);
  const neededSen = Math.ceil(totalSen * threshold);
  return {
    code: 'processing_date_unpaid',
    message: `Deposit ${fmtSen(paidSen)} of ${fmtSen(neededSen)} needed (${pct}%) ${ACT_CLAUSE[act]}`,
    field: 'Deposit',
  };
};

export type ProcessingGateFacts = {
  procDate: string | null;
  delivDate: string | null;
  todayMY: string;
  origProcDate?: string | null;
  origDelivDate?: string | null;
  variantOffenders?: readonly VariantOffenderLike[];
  kivOffenders?: readonly ColourKivOffenderLike[];
  completeness?: {
    hasCustomerName: boolean;
    hasAddress: boolean;
    hasPostcode: boolean;
  } | null;
};

export function collectProcessingGateProblems(facts: ProcessingGateFacts): SaveProblem[] {
  const out: SaveProblem[] = [];

  const kivLines = new Set((facts.kivOffenders ?? []).map((o) => o.itemCode));
  for (const off of facts.variantOffenders ?? []) {
    for (const key of off.missing) {
      if (key === 'fabricCode' && kivLines.has(off.itemCode)) continue;
      const label = axisLabel(off.group, key);
      out.push({
        code: 'variants_incomplete',
        message: `${off.itemCode} — ${label} is required`,
        line: off.itemCode,
        field: label,
      });
    }
  }

  if (facts.procDate) {
    for (const off of facts.kivOffenders ?? []) {
      const series = (off.fabricLabel ?? '').trim();
      out.push({
        code: 'fabric_colour_kiv',
        message: `${off.itemCode} — fabric colour is still KIV${series ? ` (${series})` : ''}. Confirm the colour before setting the Processing Date.`,
        line: off.itemCode,
        field: 'Fabrics',
      });
    }
  }

  if (facts.procDate && facts.completeness) {
    const { hasCustomerName, hasAddress, hasPostcode } = facts.completeness;
    if (!hasCustomerName) out.push(completenessProblem('customer_name', 'processing_date'));
    if (!hasAddress) out.push(completenessProblem('address', 'processing_date'));
    if (!hasPostcode) out.push(completenessProblem('postcode', 'processing_date'));
    if (!facts.delivDate) out.push(completenessProblem('delivery_date', 'processing_date'));
  }

  /* 2. THE DEPOSIT IS NOT A CONDITION OF THIS GATE — owner ruling, 2026-08-20.
     ────────────────────────────────────────────────────────────────────────
     His words: 「以电脑为准 —— 两边都不查」. The desktop is the standard, and
     NEITHER surface checks the money any more.

     This step used to weigh the company's deposit fraction (Houzs 30%, 2990
     50%) and refuse `processing_date_unpaid`. What that produced in practice
     was a rule that depended on WHICH SCREEN you were on rather than on the
     order: the desktop New-SO screen sent a bare `manualEntry: true` on every
     create and had the condition dropped for it, the phone sent nothing and was
     refused the identical order, and the header-edit path waived nothing at all
     — so a desktop-created RM 0 order saved on Monday and was refused on its
     first edit on Tuesday, with no hint why.

     DELETED, NOT DISABLED, and the difference is the point. Leaving
     `ProcessingGateFacts.deposit` in place with nobody feeding it would leave a
     live-looking money gate and three callers passing null — the exact shape a
     future edit "restores" by accident. The condition is removed HERE, where it
     was decided, so both surfaces get the same answer from one place and a
     reader can see it was a decision rather than an omission.

     WHAT IS DELIBERATELY UNCHANGED. The other four conditions below and above
     still refuse: an order with no customer, no address line 1, no postcode or
     no delivery date still cannot carry a Processing Date. The owner removed
     the money condition, not the releasable-order conditions — purchasing
     ordering goods for an address nobody has is a different failure.

     `depositProblem` above is still live: `collectProceedGateProblems` renders
     it for the proceed refusal. That path is an ORPHAN (soProceedGateBlocked
     has had no callers since 2026-08-18) so it refuses nothing today, and it is
     out of this ruling's scope — but it IS the trap for whoever wires a future
     proceed path, and it is flagged in docs/modules/sales-order.md. */

  const { procDate, delivDate, todayMY } = facts;
  const origProc = facts.origProcDate ?? null;
  const origDeliv = facts.origDelivDate ?? null;

  if (procDate && procDate < todayMY && procDate !== origProc) {
    out.push({
      code: 'processing_date_past',
      message: 'Processing Date cannot be in the past — today or a future date only.',
      field: 'Processing Date',
    });
  }
  if (delivDate && delivDate < todayMY && delivDate !== origDeliv) {
    out.push({
      code: 'delivery_date_past',
      message: 'Delivery Date cannot be in the past — today or a future date only.',
      field: 'Delivery Date',
    });
  }
  const pairAlreadyReported = out.some(
    (p) => p.code === 'processing_date_incomplete' && p.field === 'Delivery date',
  );
  if (!pairAlreadyReported && soDatePairRefusal({
    nextProc: procDate, nextDeliv: delivDate, origProc, origDeliv,
  })) {
    out.push({
      code: 'processing_delivery_must_pair',
      message: procDate
        ? 'A Delivery Date is required when a Processing Date is set — set both, or leave both empty.'
        : 'A Processing Date is required when a Delivery Date is set — set both, or leave both empty.',
      field: procDate ? 'Delivery Date' : 'Processing Date',
    });
  }
  if (procDate && delivDate && procDate > delivDate) {
    out.push({
      code: 'processing_after_delivery',
      message: 'Processing Date cannot be later than the Delivery Date.',
      field: 'Processing Date',
    });
  }

  return out;
}

export function validationFailedBody(problems: SaveProblem[]): {
  error: 'validation_failed';
  message: string;
  problems: SaveProblem[];
} {
  const message =
    problems.length === 1
      ? problems[0]!.message
      : `${problems.length} things need fixing before this can be saved.`;
  return { error: 'validation_failed', message, problems };
}

export type ProceedGateFacts = {
  hasCustomerName: boolean;
  hasAddress: boolean;
  hasPostcode: boolean;
  hasDeliveryDate: boolean;
  paidSen: number;
  totalSen: number;
  companyCode?: string | null;
};

export function collectProceedGateProblems(f: ProceedGateFacts): SaveProblem[] {
  const out: SaveProblem[] = [];
  const failures = proceedGateFailures({
    hasCustomerName: f.hasCustomerName,
    hasAddress: f.hasAddress,
    hasPostcode: f.hasPostcode,
    hasDeliveryDate: f.hasDeliveryDate,
    paid: f.paidSen,
    total: f.totalSen,
    companyCode: f.companyCode,
  });
  for (const cond of failures) {
    if (cond !== 'deposit') {
      out.push(completenessProblem(cond, 'proceed'));
      continue;
    }
    const shortfall = depositProblem(f.paidSen, f.totalSen, f.companyCode, 'proceed');
    if (shortfall) out.push(shortfall);
  }
  return out;
}

export function proceedGateUnmetBody(problems: SaveProblem[]): {
  error: 'proceed_gate_unmet';
  reason: string;
  problems: SaveProblem[];
} {
  return { error: 'proceed_gate_unmet', reason: proceedGateReason(problems), problems };
}

const proceedGateReason = (problems: SaveProblem[]): string =>
  problems.length > 0
    ? problems.map((p) => p.message).join('; ')
    : 'This order cannot be proceeded yet.';
