import { checkDate } from './validate';
import type { ContractTypeOptions } from './contractTypes';
import { isRentBy, tenantBillsOf, type RentBy, type TenantBill } from '../../src/lib/managedRent';

/** How an owner is paid for a unit: one revenue model per contract (migration 0093). The model decides how the
 *  monthly statement is worked out (ownerStatement.ts); the Units screen's Contract tab shows only its fields. */

export const REVENUE_MODELS = ['management', 'management_guarantee', 'management_yearly_guarantee', 'grr', 'master_lease', 'long_term'] as const;
export type RevenueModel = typeof REVENUE_MODELS[number];
export const isRevenueModel = (v: unknown): v is RevenueModel => typeof v === 'string' && (REVENUE_MODELS as readonly string[]).includes(v);

export const MODEL_LABEL: Record<RevenueModel, string> = {
  management: 'Income split',
  management_guarantee: 'Split with minimum guarantee',
  management_yearly_guarantee: 'Split with yearly guarantee',
  grr: 'Guaranteed rent (GRR)',
  master_lease: 'Master lease',
  long_term: 'Long-term let',
};

/** The model of a contract row, or of a unit with no contract. A contract that has no revenue_model (written by the
 *  import or an older screen) reads exactly as the statement read it before the column existed: a GRR contract is
 *  guaranteed rent; a contract with a monthly minimum, or on Package D, is a share with a guarantee; anything else is
 *  a management share. A unit with no contract follows its own split (Unit资料): GRR, else a share. */
export function modelOf(r: {
  contract_id?: string | null; revenue_model?: string | null; model?: string | null; minimum_guarantee?: number | string | null;
  package?: string | null; split_kind?: string | null; split_value?: number | string | null;
}): RevenueModel {
  if (r.contract_id === null) return /grr|guaranteed rent/i.test(r.split_kind ?? '') && Number(r.split_value) > 0 ? 'grr' : 'management';
  if (isRevenueModel(r.revenue_model)) return r.revenue_model;
  if (r.model === 'grr') return 'grr';
  if (Number(r.minimum_guarantee ?? 0) > 0 || r.package === 'Package D') return 'management_guarantee';
  return 'management';
}

/** A short label for lists and chips: "Share 75/20/5", "Min. RM 2,800", "GRR RM 3,000"; a managed unit let by the month
 *  (rentBy, 0527) "Rent RM 5,000/mo, operator 5%". Money in sen. */
export function termsLabel(model: RevenueModel, t: { ownerPct: number | null; agentPct?: number | null; rent?: number; guarantee?: number; rentBy?: RentBy | null }): string {
  const rm = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { maximumFractionDigits: 0 })}`;
  const pct = (n: number) => Number(n.toFixed(2));
  const split = () => {
    if (t.ownerPct == null) return '';
    const op = 100 - t.ownerPct, agent = t.agentPct ?? 0;
    return agent > 0 && agent < op ? `${pct(t.ownerPct)}/${pct(op - agent)}/${pct(agent)}` : `${pct(t.ownerPct)}/${pct(op)}`;
  };
  if (t.rentBy) return `Rent ${rm(t.rent ?? 0)}/mo${t.rentBy === 'owner' ? ' to the owner' : ''}, operator ${pct(100 - (t.ownerPct ?? 100))}%`;
  switch (model) {
    case 'management': return `Share ${split()}`.trim();
    case 'management_guarantee': return `Share ${split()}, min. ${rm(t.guarantee ?? 0)}`;
    case 'management_yearly_guarantee': return `Share ${split()}, min. ${rm(t.guarantee ?? 0)}/yr`;
    case 'grr': return `GRR ${rm(t.rent ?? 0)}/mo`;
    case 'master_lease': return `Master lease ${rm(t.rent ?? 0)}/mo`;
    case 'long_term': return `Long-term ${rm(t.rent ?? 0)}/mo`;
  }
}

export interface ContractDraft {
  revenueModel?: string; ownerPct?: number; managementPct?: number; agentPct?: number; agentName?: string | null;
  minimumGuarantee?: number; guaranteeStartsOn?: string | null; guaranteeEndsOn?: string | null;
  /** PS YGRR: the guarantee for each contract year, sen (owner_contracts.minimum_guarantee_annual). */
  yearlyGuarantee?: number;
  /** The staff's code (0125); its model must match revenueModel. */
  contractCode?: string;
  monthlyRent?: number; deposit?: number | null; tenantName?: string | null;
  /** MANAGE: the tenant's rent a month, sen (owner_contracts.grr_amount, which a share does not use otherwise). The
   *  management fee is this times the management %. */
  ownerAmount?: number | null;
  /** MANAGE: who collects that rent, and the bills the tenant pays when we do (0527, src/lib/managedRent.ts). */
  rentCollectedBy?: string | null; tenantPays?: string[] | null;
  startsOn?: string; endsOn?: string | null; renewsOn?: string | null; miscCharges?: boolean;
  /** The contract ends for good on its end date (0450c): no rent after it. Kept only on a rent with an end date. */
  notRenewed?: boolean;
  /** Rent to rent, recorded only (0161): the other deposits we pay the owner, and what we rent the unit out for. Sen. */
  depositUtilities?: number | null; depositCard?: number | null;
  rentOutAmount?: number | null; rentOutDeposit?: number | null; rentOutDepositUtilities?: number | null; rentOutDepositCard?: number | null;
}

/** The rent-to-rent grid's fields beyond the rent and deposit (0161), draft key to owner_contracts column. */
export const RENT_TO_RENT = {
  depositUtilities: 'deposit_utilities', depositCard: 'deposit_card', rentOutAmount: 'rent_out_amount',
  rentOutDeposit: 'rent_out_deposit', rentOutDepositUtilities: 'rent_out_deposit_utilities', rentOutDepositCard: 'rent_out_deposit_card',
} as const;
export type RentToRentKey = keyof typeof RENT_TO_RENT;
export const RENT_TO_RENT_KEYS = Object.keys(RENT_TO_RENT) as RentToRentKey[];

/** The 0161 columns for a draft: kept on a master lease, cleared on every other model. */
export function rentToRentColumns(d: ContractDraft): Record<(typeof RENT_TO_RENT)[RentToRentKey], number | null> {
  const lease = d.revenueModel === 'master_lease';
  return Object.fromEntries(RENT_TO_RENT_KEYS.map(k => [RENT_TO_RENT[k], lease ? d[k] ?? null : null])) as Record<(typeof RENT_TO_RENT)[RentToRentKey], number | null>;
}

/** A profit share: the owner gets a percentage of the net (with or without a guarantee). */
export const isShare = (m: RevenueModel) => m === 'management' || m === 'management_guarantee' || m === 'management_yearly_guarantee';
/** Let to one tenant: the owner gets the tenant's rent less the operator %. */
export const isTenancy = (m: RevenueModel) => m === 'long_term';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const sen = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;

/** Field-keyed problems with a contract for one model, empty when it can be saved. Only the chosen model's fields
 *  are checked; the others are ignored (and cleared on save). */
export function invalidDraft(d: ContractDraft, options: ContractTypeOptions): Record<string, string> {
  const f: Record<string, string> = {};
  if (!isRevenueModel(d.revenueModel)) { f.revenueModel = 'Pick one income model.'; return f; }
  const m = d.revenueModel;
  if (!d.startsOn || !DATE.test(d.startsOn)) f.startsOn = 'Enter the start date.';
  if (d.endsOn && (!DATE.test(d.endsOn) || (d.startsOn && d.endsOn < d.startsOn))) f.endsOn = 'The end date must be on or after the start date.';
  if (d.renewsOn && (!DATE.test(d.renewsOn) || (d.startsOn && d.renewsOn <= d.startsOn))) f.renewsOn = 'Renewal must be after the start date.';
  if (isShare(m)) {
    const o = Number(d.ownerPct), g = Number(d.managementPct), a = Number(d.agentPct ?? 0);
    for (const [k, v] of [['ownerPct', o], ['managementPct', g], ['agentPct', a]] as const) if (!Number.isFinite(v) || v < 0 || v > 100) f[k] = 'Enter 0 to 100.';
    if (!f.ownerPct && !f.managementPct && !f.agentPct && Math.abs(o + g + a - 100) > 0.001) f.ownerPct = `Owner, management and agent must add up to 100% (now ${Number((o + g + a).toFixed(2))}%).`;
    if (m === 'management_yearly_guarantee' && (!sen(d.yearlyGuarantee) || !d.yearlyGuarantee)) f.yearlyGuarantee = 'Enter the guarantee for each contract year.';
    if (options.hasFixedOwnerAmount && (!sen(d.ownerAmount) || !d.ownerAmount)) f.ownerAmount = "Enter the tenant's monthly rent.";
    if (options.hasFixedOwnerAmount && !isRentBy(d.rentCollectedBy)) f.rentCollectedBy = 'Pick who collects the rent.';
    if (!options.hasAgentShare && !f.agentPct && a > 0) f.agentPct = 'This contract type has no agent share.';
    if (m === 'management_guarantee') {
      if (!sen(d.minimumGuarantee) || !d.minimumGuarantee) f.minimumGuarantee = 'Enter the monthly minimum.';
      if (d.guaranteeStartsOn && !DATE.test(d.guaranteeStartsOn)) f.guaranteeStartsOn = 'Enter a date.';
      if (d.guaranteeEndsOn && (!DATE.test(d.guaranteeEndsOn) || (d.guaranteeStartsOn && d.guaranteeEndsOn < d.guaranteeStartsOn))) f.guaranteeEndsOn = 'The end must be on or after the start.';
    }
  } else {
    if (!sen(d.monthlyRent) || !d.monthlyRent) f.monthlyRent = 'Enter the monthly rent.';
    if (m === 'master_lease' && d.deposit != null && !sen(d.deposit)) f.deposit = 'Enter the deposit in ringgit.';
    if (m === 'master_lease') for (const k of RENT_TO_RENT_KEYS) if (d[k] != null && !sen(d[k])) f[k] = 'Enter an amount in ringgit.';
    if (isTenancy(m)) {
      if (!d.tenantName?.trim()) f.tenantName = 'Enter the tenant.';
      const g = Number(d.managementPct ?? 0);
      if (!Number.isFinite(g) || g < 0 || g > 100) f.managementPct = 'Enter 0 to 100.';
    }
  }
  // The pattern checks above let a non-existent day such as 31 February through.
  for (const k of ['startsOn', 'endsOn', 'renewsOn', 'guaranteeStartsOn', 'guaranteeEndsOn'] as const) if (!f[k]) checkDate(f, k, d[k]);
  return f;
}

/** The owner_contracts columns for a valid draft. Fields that do not belong to the model are cleared, so switching
 *  model never leaves an old guarantee or rent behind for the statement to pick up. */
export function draftColumns(d: ContractDraft, options: ContractTypeOptions) {
  const m = d.revenueModel as RevenueModel;
  const share = isShare(m);
  const operator = share ? 100 - Number(d.ownerPct) : isTenancy(m) && !options.hasNoOperatorShare ? Number(d.managementPct ?? 0) : 0;
  return {
    revenue_model: m,
    model: m === 'grr' ? 'grr' : 'management',
    management_fee_pct: Number(operator.toFixed(4)),
    agent_fee_pct: share && Number(d.agentPct ?? 0) > 0 ? Number(d.agentPct) : null,
    agent_name: share ? (d.agentName?.trim() || null) : null,
    minimum_guarantee: m === 'management_guarantee' ? Number(d.minimumGuarantee) : 0,
    // Only PS YGRR reads the yearly figure; on other models the imported one (informational) is left alone.
    ...(m === 'management_yearly_guarantee' ? { minimum_guarantee_annual: Number(d.yearlyGuarantee) } : {}),
    guarantee_starts_on: m === 'management_guarantee' ? (d.guaranteeStartsOn || null) : null,
    guarantee_ends_on: m === 'management_guarantee' ? (d.guaranteeEndsOn || null) : null,
    grr_amount: share ? (options.hasFixedOwnerAmount ? Number(d.ownerAmount ?? 0) : 0) : Number(d.monthlyRent),
    deposit_amount: m === 'master_lease' ? (d.deposit ?? null) : null,
    tenant_name: isTenancy(m) ? (d.tenantName?.trim() || null) : null,
    starts_on: d.startsOn!, ends_on: d.endsOn || null, renews_on: d.renewsOn || null,
    // Misc goes by the occupancy of short stays: a unit let by the month (a fixed owner amount) has none.
    misc_charges: share && !options.hasFixedOwnerAmount && d.miscCharges ? 1 : 0,
  };
}
export type ContractColumns = ReturnType<typeof draftColumns>;
/** owner_contracts.not_renewed (0450c) for a draft: only a rent has one to stop (a managed unit's too), and only with an
 *  end date. Kept out of draftColumns, which every save writes, so a save still works before that column is there. */
export const notRenewedColumn = (d: ContractDraft, c: Pick<ContractColumns, 'revenue_model' | 'ends_on'>, options: ContractTypeOptions): 0 | 1 =>
  d.notRenewed === true && (!isShare(c.revenue_model) || options.hasFixedOwnerAmount) && !!c.ends_on ? 1 : 0;
export interface ManagedColumns { rent_collected_by: RentBy | null; tenant_pays: string | null }
/** owner_contracts.rent_collected_by and tenant_pays (0527) for a draft: kept on a type with a fixed owner amount, cleared
 *  on every other. The tenant's bills matter only when we collect the rent. Kept out of draftColumns, as above. */
export function managedColumns(d: ContractDraft, options: ContractTypeOptions): ManagedColumns {
  const by = options.hasFixedOwnerAmount && isRentBy(d.rentCollectedBy) ? d.rentCollectedBy : null;
  const bills: TenantBill[] = by === 'company' && Array.isArray(d.tenantPays) ? tenantBillsOf(d.tenantPays.join(',')) : [];
  return { rent_collected_by: by, tenant_pays: bills.join(',') || null };
}

/** Whether a save changes what the statements are worked out on: the type, the shares, the rent and who collects it, the
 *  tenant's bills, the minimums or the misc box; not dates, names or the rent-to-rent record. Only such a change can apply from a later month (the
 *  Contract tab's "From which month?", chew 11 Dec 2026). `cur`: the owner_contracts row in force, with its model and
 *  code as read (modelOf, codeOf); `c` and `code`: the save's columns and code. */
export function termsDiffer(cur: Record<string, unknown>, curModel: RevenueModel, curCode: string | null,
  c: Pick<ContractColumns, 'revenue_model' | 'management_fee_pct' | 'agent_fee_pct' | 'grr_amount' | 'minimum_guarantee' | 'misc_charges'> & { minimum_guarantee_annual?: number } & Partial<ManagedColumns>, code: string): boolean {
  const n = (v: unknown) => Number(v ?? 0);
  const other = (k: keyof ManagedColumns) => c[k] !== undefined && (cur[k] ?? null) !== c[k];
  return curModel !== c.revenue_model || (curCode ?? code) !== code
    || n(cur.management_fee_pct) !== n(c.management_fee_pct) || n(cur.agent_fee_pct) !== n(c.agent_fee_pct)
    || n(cur.grr_amount) !== n(c.grr_amount) || n(cur.minimum_guarantee) !== n(c.minimum_guarantee)
    || (c.minimum_guarantee_annual !== undefined && n(cur.minimum_guarantee_annual) !== n(c.minimum_guarantee_annual))
    || n(cur.misc_charges) !== n(c.misc_charges) || other('rent_collected_by') || other('tenant_pays');
}
