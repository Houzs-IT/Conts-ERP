import type { DataQuality } from './governance';
import { fmtSen } from '../../scm/shared/format';

export type ReleaseDecision =
  | 'RELEASE'
  | 'RELEASE_WITH_COLLECTION'
  | 'HOLD';

export interface ReleasePolicy {
  /** Fraction of the order total (0..1) that must be paid BEFORE dispatch. The
   *  Houzs default is 0: the balance is a POD collection, not a dispatch blocker.
   *  Raise it (e.g. 0.5 to require the deposit be in) to turn on a hard hold. */
  minPaidFractionToRelease: number;
}

export const DEFAULT_RELEASE_POLICY: ReleasePolicy = { minPaidFractionToRelease: 0 };

export interface ReleaseGateInput {
  totalSen: number;
  paidSen: number;
  policy?: ReleasePolicy;
  /** The freshness/integrity of the figures. RED never RELEASEs — an unreconciled
   *  or missing balance is exactly when the spec says stop and escalate (§10.2). */
  dataQuality?: DataQuality;
}

export interface ReleaseGate {
  totalSen: number;
  paidSen: number;
  remainingSen: number;
  paidFraction: number;
  decision: ReleaseDecision;
  collectOnDeliverySen: number;
  reason: string;
  needsEscalation: boolean;
}

const clampFraction = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

export function computeReleaseGate(input: ReleaseGateInput): ReleaseGate {
  const totalSen = Math.max(0, Math.round(input.totalSen || 0));
  const paidSen = Math.max(0, Math.round(input.paidSen || 0));
  const remainingSen = Math.max(0, totalSen - paidSen);
  const paidFraction = totalSen <= 0 ? 1 : clampFraction(paidSen / totalSen);
  const dq = input.dataQuality ?? 'GREEN';
  const floor = input.policy?.minPaidFractionToRelease ?? DEFAULT_RELEASE_POLICY.minPaidFractionToRelease;

  if (dq === 'RED') {
    return {
      totalSen, paidSen, remainingSen, paidFraction,
      decision: 'HOLD', collectOnDeliverySen: 0, needsEscalation: true,
      reason: 'payment figures are unreconciled (data-quality RED) — hold and escalate, do not dispatch on an untrusted balance',
    };
  }

  if (totalSen > 0 && paidFraction < floor) {
    return {
      totalSen, paidSen, remainingSen, paidFraction,
      decision: 'HOLD', collectOnDeliverySen: 0, needsEscalation: false,
      reason: `paid ${(paidFraction * 100).toFixed(0)}% is below the ${(floor * 100).toFixed(0)}% required before dispatch — human approval required`,
    };
  }

  if (remainingSen <= 0) {
    return {
      totalSen, paidSen, remainingSen, paidFraction,
      decision: 'RELEASE', collectOnDeliverySen: 0, needsEscalation: false,
      reason: 'fully paid — clear to dispatch',
    };
  }

  return {
    totalSen, paidSen, remainingSen, paidFraction,
    decision: 'RELEASE_WITH_COLLECTION', collectOnDeliverySen: remainingSen, needsEscalation: false,
    reason: `clear to dispatch; POD to collect the ${fmtSen(remainingSen)} balance on delivery`,
  };
}
