export type Stage = 'income' | 'cleaning' | 'utilities' | 'additional' | 'misc' | 'o2';
export const STAGES: Stage[] = ['income', 'cleaning', 'utilities', 'additional', 'misc', 'o2'];
export const STAGE_LABEL: Record<Stage, string> = { income: 'Revenue', cleaning: 'Cleaning', utilities: 'Utilities', additional: 'Add. ded.', misc: 'Misc', o2: 'O2' };
