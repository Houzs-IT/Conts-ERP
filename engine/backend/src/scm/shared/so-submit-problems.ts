import { SOFA_MIX_REASON } from '../lib/main-mix';
import { soLocationProblem } from '../lib/so-location-gate';
import {
  collectProcessingGateProblems,
  type ProcessingGateFacts,
  type SaveProblem,
} from './so-save-problems';

export type SubmitPaymentGap = { row: number; method: string; missing: string };

export function soPaymentSubFieldGap(d: {
  methodLabel: string;
  merchantProvider?: string | null;
  installmentMonthsLabel?: string | null;
  onlineType?: string | null;
  convertedFromDocNo?: string | null;
}): string | null {
  if (d.methodLabel === 'Convert') return d.convertedFromDocNo ? null : 'order the money comes from';
  if (d.methodLabel === 'Merchant') {
    if (!d.merchantProvider) return 'Bank';
    if (!d.installmentMonthsLabel) return 'Plan';
    return null;
  }
  if (d.methodLabel === 'Online') {
    if (!d.onlineType) return 'Sub-Type';
    return null;
  }
  return null;
}

export interface SoSubmitFacts {
  customerName: string;
  phone: string;
  phoneOptional?: boolean;
  hasNamedLine: boolean;
  asDraft: boolean;
  hasVenue: boolean;
  hasSalesperson: boolean;
  fairChosen: boolean;
  noFair: boolean;
  fairDayMissing: boolean;
  gateLocation: boolean;
  companyCode: unknown;
  salesLocation: string | null | undefined;
  customerState: string | null | undefined;
  gate: ProcessingGateFacts;
  sofaMixConflict: boolean;
  paymentGaps: readonly SubmitPaymentGap[];
  extra?: readonly SaveProblem[];
  renovation?: boolean;
}

const requiredFieldProblem = (label: string): SaveProblem => ({
  code: 'required_field',
  message: `${label} is required.`,
  field: label,
});

export function collectSoSubmitProblems(facts: SoSubmitFacts): SaveProblem[] {
  const out: SaveProblem[] = [];

  const proceeding = !!facts.gate.procDate;
  const gateWillRestateCustomer =
    proceeding && !!facts.gate.completeness && !facts.gate.completeness.hasCustomerName;
  if (facts.customerName.trim() === '' && !gateWillRestateCustomer) {
    out.push(requiredFieldProblem('Customer name'));
  }
  const canPhoneWait = facts.phoneOptional || (facts.asDraft && facts.renovation);
  if (facts.phone.trim() === '' && !canPhoneWait) out.push(requiredFieldProblem('Phone number'));
  if (!facts.hasNamedLine) out.push(requiredFieldProblem('At least one line item with a product'));
  if (!facts.asDraft && facts.renovation) {
    if (!facts.hasSalesperson) out.push(requiredFieldProblem('Salesperson'));
  } else if (!facts.asDraft) {
    if (!facts.hasVenue) out.push(requiredFieldProblem('Venue'));
    if (!facts.fairChosen && !facts.noFair) {
      out.push({ code: 'fair_required', message: 'Pick the Fair, or mark it No fair (showroom).', field: 'Fair' });
    }
    if (facts.fairDayMissing) out.push(requiredFieldProblem('Fair day'));
    if (!facts.hasSalesperson) out.push(requiredFieldProblem('Salesperson'));
  }

  for (const p of collectProcessingGateProblems(facts.gate)) out.push(p);

  if (facts.gateLocation) {
    const loc = soLocationProblem({
      companyCode: facts.companyCode,
      salesLocation: facts.salesLocation,
      customerState: facts.customerState,
    });
    if (loc) out.push(loc);
  }

  if (facts.sofaMixConflict) {
    out.push({ code: 'sofa_mix', message: SOFA_MIX_REASON, field: 'Line items' });
  }

  for (const g of facts.paymentGaps) {
    out.push({
      code: 'payment_method_field_required',
      message: `Payment ${g.row} (${g.method}) needs a ${g.missing}.`,
      field: `Payment ${g.row}`,
    });
  }

  for (const p of facts.extra ?? []) out.push(p);

  return out;
}
