import type { OrderKind } from '../../conts/parties';
import { advanceParent, type AdvanceKind } from '../../acc/reno-advance-account';
import { RenoError, type RenoDb } from './renovation-db';

export interface ConvertProblem { code: string; message: string }

export interface DeliveryAddress { address1: string; address2: string; state: string; city: string; postcode: string; country: string }

const REQUIRED_ADDRESS_PARTS = [
  ['address1', 'address line 1'], ['address2', 'address line 2'], ['state', 'state'], ['city', 'city'], ['postcode', 'postcode'],
] as const satisfies ReadonlyArray<readonly [keyof DeliveryAddress, string]>;

export interface ConvertFacts {
  instalmentCount: number;
  pricedLines: ReadonlyArray<{ itemCode: string | null; description: string }>;
  catalogCodes: { has(code: string): boolean };
  orderKind: OrderKind;
}

export const advanceKindOf = (orderKind: OrderKind): AdvanceKind => (orderKind === 'INHOUSE_RENOVATION' ? 'INHOUSE_RENOVATION' : 'RENOVATION');

export function noCustomerControl(orderKind: OrderKind): ConvertProblem {
  const [label, account] = orderKind === 'INHOUSE_RENOVATION' ? ['inhouse renovation', '302-0000'] : ['renovation', '301-0000'];
  return {
    code: 'no_customer_control',
    message: `No customer control account is mapped for ${label} contracts (normally ${account}). Ask finance to map it before converting this quotation.`,
  };
}

async function advanceParentProblem(db: RenoDb, companyId: number, orderKind: OrderKind): Promise<ConvertProblem | null> {
  try {
    await advanceParent(db, companyId, advanceKindOf(orderKind));
    return null;
  } catch (error) {
    if (error instanceof RenoError) return { code: error.code, message: error.message };
    throw error;
  }
}

export async function convertProblems(db: RenoDb, companyId: number, facts: ConvertFacts): Promise<ConvertProblem[]> {
  const problems: ConvertProblem[] = [];
  if (facts.instalmentCount === 0) problems.push({ code: 'no_payment_terms', message: 'Add the payment terms.' });

  const linesWithoutProduct = facts.pricedLines.filter((line) => !line.itemCode).map((line) => line.description.trim() || 'a line with no description');
  if (linesWithoutProduct.length) {
    problems.push({ code: 'lines_without_sku', message: `Pick a product for ${linesWithoutProduct.join(', ')}. Use an RN- product for free text.` });
  }
  const unknownCodes = [...new Set(facts.pricedLines.flatMap((line) => (line.itemCode && !facts.catalogCodes.has(line.itemCode) ? [line.itemCode] : [])))];
  if (unknownCodes.length) problems.push({ code: 'unknown_products', message: `Products not in the catalog: ${unknownCodes.join(', ')}.` });

  const mappedControls = await db.q('select 1 from scm.acc_debtor_control_map where company_id = $1 and order_kind = $2', [companyId, facts.orderKind]);
  if (mappedControls.length === 0) problems.push(noCustomerControl(facts.orderKind));
  const advanceProblem = await advanceParentProblem(db, companyId, facts.orderKind);
  if (advanceProblem) problems.push(advanceProblem);
  return problems;
}

export function customerProblem(name: string, phone: string): ConvertProblem | null {
  if (name && phone) return null;
  const missing = name ? 'phone' : phone ? 'name' : 'name and phone';
  return { code: 'customer_details_missing', message: `Add the customer ${missing}.` };
}

export function unitProblem(unitNo: string): ConvertProblem | null {
  return unitNo.trim() ? null : { code: 'unit_missing', message: 'Add the unit.' };
}

export function addressProblem(address: DeliveryAddress): ConvertProblem | null {
  const missingParts = REQUIRED_ADDRESS_PARTS.filter(([part]) => !address[part].trim()).map(([, label]) => label);
  return missingParts.length ? { code: 'delivery_address_missing', message: `Add the delivery address: ${missingParts.join(', ')}.` } : null;
}

export function convertChecklist(problems: readonly ConvertProblem[]): string {
  return problems.length === 1
    ? problems[0].message
    : [`${problems.length} things are needed before this quotation can convert:`, ...problems.map((problem) => `- ${problem.message}`)].join('\n');
}
