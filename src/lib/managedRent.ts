/** A managed unit let by the month to one tenant: a contract type with a fixed owner amount (Listing management), and who
 *  collects the tenant's rent (owner_contracts.rent_collected_by and tenant_pays, migration 0527). chew agreed on 21 Dec
 *  2026 how the two kinds are settled with the owner:
 *   - The Conts collects the rent: the owner is paid the rent less our fee and the costs the owner bears. The bills the
 *     tenant pays (tenant_pays) are not the owner's, so they are never deducted.
 *   - the owner collects the rent and pays the bills: only our fee on the rent is income, and the owner is paid nothing.
 *  Shared by the app and functions/ (like statementTerms.ts). */
export type RentBy = 'company' | 'owner';
export const RENT_BY: readonly { value: RentBy; label: string; help: string }[] = [
  { value: 'company', label: 'The Conts', help: 'The owner is paid the rent less the operator share and the costs the owner pays.' },
  { value: 'owner', label: 'Owner', help: 'Only the operator share is income. The owner is paid nothing and no bills are deducted.' },
];
/** The first month a managed unit's rent and fee are worked out here. The months before were settled outside the system. */
export const MANAGED_RENT_FROM = '2026-11';
export const isRentBy = (v: unknown): v is RentBy => v === 'company' || v === 'owner';

export type TenantBill = 'electricity' | 'water' | 'internet' | 'sewerage';
export const TENANT_BILLS: readonly { value: TenantBill; label: string }[] = [
  { value: 'electricity', label: 'Electricity' }, { value: 'water', label: 'Water' }, { value: 'internet', label: 'Internet' }, { value: 'sewerage', label: 'Indah Water' },
];
/** The bills on a contract's comma list, in the order above; anything else on it is left out. */
export const tenantBillsOf = (list: string | null | undefined): TenantBill[] => {
  const on = new Set((list ?? '').split(',').map(s => s.trim()));
  return TENANT_BILLS.filter(b => on.has(b.value)).map(b => b.value);
};
/** "Electricity, Water" for a list of bills; empty for none. */
export const tenantBillsText = (bills: readonly TenantBill[]): string => TENANT_BILLS.filter(b => bills.includes(b.value)).map(b => b.label).join(', ');
