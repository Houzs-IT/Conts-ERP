export interface BankRow { code: string; name: string; sortOrder: number; isActive: boolean }

export const BUILT_IN_BANKS: readonly BankRow[] = [
  ['MBBE', 'Maybank'], ['PBBB', 'Public Bank'], ['CIBB', 'CIMB'], ['RHBB', 'RHB'], ['HLBB', 'Hong Leong Bank'],
  ['AMBB', 'AmBank'], ['BIMB', 'Bank Islam'], ['UOVB', 'UOB'], ['OCBC', 'OCBC'],
].map(([code, name], n) => ({ code, name, sortOrder: (n + 1) * 10, isActive: true }));

export const bankCodeOf = (raw: string): string => raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

export const bankCodeProblem = (code: string): string | null =>
  /^[A-Z0-9]{2,11}$/.test(code) ? null : 'Use 2 to 11 letters or digits, such as MBBE.';
