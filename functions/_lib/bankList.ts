/** The banks an owner's payout account is picked from (Owners > Banks, migration 0420). No imports, so the screens use
 *  the same list and rules: before 0420, and while the list loads, it is the fixed list below, the one the screens
 *  offered. The code is what owners.bank_name keeps; the name is what the screens and the payouts Excel print. */
export interface BankRow { code: string; name: string; sortOrder: number; isActive: boolean }

export const BUILT_IN_BANKS: readonly BankRow[] = [
  ['MBBE', 'Maybank'], ['PBBB', 'Public Bank'], ['CIBB', 'CIMB'], ['RHBB', 'RHB'], ['HLBB', 'Hong Leong Bank'],
  ['AMBB', 'AmBank'], ['BIMB', 'Bank Islam'], ['UOVB', 'UOB'], ['OCBC', 'OCBC'],
].map(([code, name], n) => ({ code, name, sortOrder: (n + 1) * 10, isActive: true }));

/** A bank code as it is kept: capitals and digits only (" mbbe" -> "MBBE"). */
export const bankCodeOf = (raw: string): string => raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Why a code cannot be used, or null: 2 to 11 capitals or digits, as bank codes are (MBBE, or a SWIFT code). */
export const bankCodeProblem = (code: string): string | null =>
  /^[A-Z0-9]{2,11}$/.test(code) ? null : 'Use 2 to 11 letters or digits, such as MBBE.';
