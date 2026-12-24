import { loadInputs, withYearToDate, computeMonth, statementSettings, termsFor, unitForMonth, endedBefore, type Query, type UnitRow, type UnitMonth } from './ownerStatement';
import { modelOf, isRevenueModel, termsLabel, isShare, isTenancy, RENT_TO_RENT, RENT_TO_RENT_KEYS, type RevenueModel, type ContractColumns, type ManagedColumns, type RentToRentKey } from './revenueModel';
import { isRentBy, tenantBillsOf, type RentBy, type TenantBill } from '../../src/lib/managedRent';
import { monthEndExclusive } from './revenue';
import { shiftMonth } from './expenses';
import { codeOf, type ContractCode } from './unitPurpose';
import { BUILT_IN_CONTRACT_TYPES, type ContractTypeRow } from './contractTypes';

export interface ContractView {
  id: string | null; revenueModel: RevenueModel; termsLabel: string;
  ownerPct: number | null; managementPct: number | null; agentPct: number | null; agentName: string | null;
  minimumGuarantee: number; guaranteeStartsOn: string | null; guaranteeEndsOn: string | null;
  yearlyGuarantee: number;
  contractCode: ContractCode;
  typeStored: boolean;
  agreementDocumentId: string | null;
  monthlyRent: number; deposit: number | null; tenantName: string | null;
  ownerAmount: number | null;
  rentCollectedBy: RentBy | null; tenantPays: TenantBill[];
  startsOn: string | null; endsOn: string | null; renewsOn: string | null; miscCharges: boolean;
  notRenewed: boolean;
  rentToRent: Record<RentToRentKey, number | null>;
  sharedWith: number; createdAt: string | null;
}

const noRentToRent = (): Record<RentToRentKey, number | null> => Object.fromEntries(RENT_TO_RENT_KEYS.map(k => [k, null])) as Record<RentToRentKey, number | null>;
const rentToRentOf = (c: Record<string, unknown>): Record<RentToRentKey, number | null> =>
  Object.fromEntries(RENT_TO_RENT_KEYS.map(k => [k, c[RENT_TO_RENT[k]] == null ? null : Number(c[RENT_TO_RENT[k]])])) as Record<RentToRentKey, number | null>;

export function contractView(c: any | null, unit: { split_kind?: string | null; split_value?: number | null; package?: string | null; misc_charges?: number | null }, defaultFeePct: number, sharedWith = 0, types: readonly ContractTypeRow[] = BUILT_IN_CONTRACT_TYPES): ContractView {
  if (!c) {
    const model = modelOf({ contract_id: null, split_kind: unit.split_kind, split_value: unit.split_value });
    const ownerPct = model === 'management' ? (/profit share/i.test(unit.split_kind ?? '') && unit.split_value != null ? Number(unit.split_value) : 100 - defaultFeePct) : null;
    const rent = model === 'grr' ? Number(unit.split_value ?? 0) : 0;
    return {
      id: null, revenueModel: model, termsLabel: termsLabel(model, { ownerPct, rent }), ownerPct, managementPct: ownerPct == null ? null : 100 - ownerPct, agentPct: null, agentName: null,
      minimumGuarantee: 0, guaranteeStartsOn: null, guaranteeEndsOn: null, yearlyGuarantee: 0, contractCode: codeOf(types, model), typeStored: false, agreementDocumentId: null, monthlyRent: rent, deposit: null, tenantName: null, ownerAmount: null, rentCollectedBy: null, tenantPays: [],
      startsOn: null, endsOn: null, renewsOn: null, miscCharges: Number(unit.misc_charges ?? 0) === 1, notRenewed: false, rentToRent: noRentToRent(), sharedWith: 0, createdAt: null,
    };
  }
  const model = modelOf({ ...c, package: unit.package });
  const fee = Number(c.management_fee_pct ?? defaultFeePct), agent = c.agent_fee_pct == null ? null : Number(c.agent_fee_pct);
  const share = isShare(model);
  const ownerPct = share ? 100 - fee : null;
  const code = codeOf(types, model, c.contract_code);
  const rentBy = model === 'management' && isRentBy(c.rent_collected_by) ? c.rent_collected_by : null;
  return {
    id: c.id, revenueModel: model,
    termsLabel: termsLabel(model, { ownerPct, agentPct: agent, rentBy, rent: Number(c.grr_amount ?? 0), guarantee: Number(model === 'management_yearly_guarantee' ? c.minimum_guarantee_annual ?? 0 : c.minimum_guarantee ?? 0) }),
    ownerPct, managementPct: share ? fee - (agent ?? 0) : isTenancy(model) ? fee : null, agentPct: share ? agent : null, agentName: c.agent_name ?? null,
    minimumGuarantee: model === 'management_guarantee' ? Number(c.minimum_guarantee ?? 0) : 0,
    yearlyGuarantee: model === 'management_yearly_guarantee' ? Number(c.minimum_guarantee_annual ?? 0) : 0,
    contractCode: code, typeStored: types.some(t => t.code === c.contract_code) || isRevenueModel(c.revenue_model), agreementDocumentId: c.agreement_document_id ?? null,
    guaranteeStartsOn: c.guarantee_starts_on ?? null, guaranteeEndsOn: c.guarantee_ends_on ?? null,
    ownerAmount: types.find(type => type.code === code)?.hasFixedOwnerAmount ? Number(c.grr_amount ?? 0) : null,
    rentCollectedBy: rentBy, tenantPays: rentBy === 'company' ? tenantBillsOf(c.tenant_pays) : [],
    monthlyRent: share ? 0 : Number(c.grr_amount ?? 0), deposit: c.deposit_amount == null ? null : Number(c.deposit_amount), tenantName: c.tenant_name ?? null,
    startsOn: c.starts_on ?? null, endsOn: c.ends_on ?? null, renewsOn: c.renews_on ?? null, miscCharges: Number(c.misc_charges ?? 0) === 1,
    notRenewed: Number(c.not_renewed ?? 0) === 1 && !!c.ends_on,
    rentToRent: rentToRentOf(c), sharedWith, createdAt: c.created_at ?? null,
  };
}

export interface Example {
  month: string; model: RevenueModel; nights: number; occupancy: number;
  managed?: { rentBy: RentBy; rent: number; feePct: number };
  income: number; costs: { label: string; amount: number }[]; costsTotal: number; net: number;
  ownerPct: number | null; ownerShare: number; operatorShare: number; managementShare: number; agentShare: number;
  guarantee: number; topUp: number; rent: number; payout: number; adjustments: number; netPayout: number;
  yearly: UnitMonth['yearly'] | null;
  company: { income: number; costs: number; rentToOwner: number; result: number } | null;
  otherPayers: number;
}

export async function unitExample(q: Query, unitId: string, month: string, draftTerms?: ContractColumns & Partial<ManagedColumns> & { not_renewed?: 0 | 1 }): Promise<Example | null> {
  const [settings, inputs] = await Promise.all([statementSettings(q), loadInputs(q, `${month}-01`, monthEndExclusive(month), { unitId })]);
  const base = inputs.units.find(u => u.id === unitId);
  if (!base) return null;
  let unit: UnitRow = base;
  if (draftTerms) {
    const c = draftTerms;
    unit = {
      ...base, history: undefined, contract_id: base.contract_id ?? 'draft', revenue_model: c.revenue_model, model: c.model, management_fee_pct: c.management_fee_pct,
      agent_fee_pct: c.agent_fee_pct, grr_amount: c.grr_amount, minimum_guarantee: c.minimum_guarantee, guarantee_starts_on: c.guarantee_starts_on,
      guarantee_ends_on: c.guarantee_ends_on, starts_on: c.starts_on, ends_on: c.ends_on, tenant_name: c.tenant_name, contract_misc: c.misc_charges,
      minimum_guarantee_annual: c.minimum_guarantee_annual ?? base.minimum_guarantee_annual ?? null, not_renewed: c.not_renewed ?? 0,
      rent_collected_by: c.rent_collected_by ?? null, tenant_pays: c.tenant_pays ?? null, locked_without_rent: undefined,
    };
  }
  const m = computeMonth(month, await withYearToDate(q, { ...inputs, units: [unit] }, month, settings), settings, 'dated').find(x => x.unitId === unitId) as UnitMonth;
  const terms = termsFor(unitForMonth(unit, month), settings.defaultFeePct);
  const others = await q<{ total: number; all_costs: number }>(`
    SELECT COALESCE(SUM(amount) FILTER (WHERE charge_to <> 'owner'), 0) AS total, COALESCE(SUM(amount), 0) AS all_costs
    FROM expenses WHERE unit_id = ? AND incurred_on >= ? AND incurred_on < ?`, unitId, `${month}-01`, monthEndExclusive(month));
  const otherPayers = Number(others[0]?.total ?? 0), allCosts = Number(others[0]?.all_costs ?? 0);

  let company: Example['company'] = null;
  if (terms.model === 'grr' || terms.model === 'master_lease') {
    const trading = computeMonth(month, { ...inputs, units: [{ ...unit, contract_id: 'trading', revenue_model: 'management', model: 'management', management_fee_pct: 100, minimum_guarantee: 0, contract_misc: 0, unit_misc: 0, history: undefined }] }, settings, 'dated')[0];
    const rent = endedBefore(month, terms) && !inputs.frozen?.has(`${unitId}|${month}`) ? 0 : Math.round(terms.fixedRent);
    company = { income: trading.gross, costs: allCosts, rentToOwner: rent, result: trading.gross - allCosts - rent };
  }
  const agentPct = terms.agentPct ?? 0;
  const agentShare = m.managed ? m.managed.agent : m.ownerPct != null && agentPct > 0 && !isTenancy(terms.model) ? Math.round((m.net * agentPct) / 100) : 0;
  return {
    month, model: terms.model, nights: m.nights, occupancy: m.occupancy,
    ...(terms.rentBy && m.managed ? { managed: { rentBy: terms.rentBy, rent: m.managed.rent, feePct: terms.rentFeePct ?? 0 } } : {}),
    income: m.gross, costs: m.deductionGroups.filter(g => g.amount).map(g => ({ label: g.label, amount: g.amount })), costsTotal: m.deductions, net: m.net,
    ownerPct: m.ownerPct, ownerShare: m.ownerShare, operatorShare: m.operatorShare, managementShare: m.operatorShare - agentShare, agentShare,
    guarantee: m.guarantee, topUp: m.topUp, rent: terms.model === 'master_lease' ? 0 : m.fixedRent, payout: m.payoutBeforeAdjustments,
    adjustments: m.adjustmentsTotal, netPayout: m.netPayout, company, otherPayers, yearly: m.yearly ?? null,
  };
}

export const lastMonth = (today: string) => shiftMonth(today.slice(0, 7), -1);
