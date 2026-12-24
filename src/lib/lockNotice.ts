import type { Tone } from './types';

export const incomeLockedToast = (notice: string) => ({ tone: 'info' as Tone, title: 'Income is locked', body: notice });
