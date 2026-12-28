import { can } from './access';
import { STAGES, type Stage } from './stageLocks';

type Session = Parameters<typeof can>[0];

export const LOCK_POWER: Record<Stage, { area: string; permission: string }> = {
  income: { area: 'lockIncome', permission: 'Lock income' },
  cleaning: { area: 'lockDeductions', permission: 'Lock deductions' },
  utilities: { area: 'lockDeductions', permission: 'Lock deductions' },
  additional: { area: 'lockDeductions', permission: 'Lock deductions' },
  misc: { area: 'lockDeductions', permission: 'Lock deductions' },
  o2: { area: 'lockO2', permission: 'Lock O2' },
};

export function lockMay(session: Session): { lock: Record<Stage, boolean>; unlock: boolean } {
  return {
    lock: Object.fromEntries(STAGES.map(s => [s, can(session, LOCK_POWER[s].area, 'edit')])) as Record<Stage, boolean>,
    unlock: can(session, 'unlockStep', 'edit'),
  };
}

export const anyLockPower = (session: Session): boolean => {
  const may = lockMay(session);
  return may.unlock || STAGES.some(s => may.lock[s]);
};
