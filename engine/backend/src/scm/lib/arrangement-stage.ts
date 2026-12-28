export type ArrangementStage = 'PENDING_DATE' | 'PENDING_TIME' | 'TIME_ARRANGED';

export type DateArrangement = 'PENDING_DATE' | 'DATE_ARRANGED';
export type TimeArrangement = 'PENDING_TIME' | 'TIME_ARRANGED';

export function deriveArrangementStage(input: {
  deliveryState: string | null | undefined;
  dateConfirmed: boolean;
  onActiveTrip: boolean;
}): ArrangementStage | null {
  if (input.deliveryState !== 'PENDING_SCHEDULE') return null;
  if (input.onActiveTrip) return 'TIME_ARRANGED';
  if (input.dateConfirmed) return 'PENDING_TIME';
  return 'PENDING_DATE';
}

export function dateSideOf(stage: ArrangementStage | null): DateArrangement | null {
  if (stage == null) return null;
  return stage === 'PENDING_DATE' ? 'PENDING_DATE' : 'DATE_ARRANGED';
}

export function timeSideOf(stage: ArrangementStage | null): TimeArrangement | null {
  if (stage === 'PENDING_TIME') return 'PENDING_TIME';
  if (stage === 'TIME_ARRANGED') return 'TIME_ARRANGED';
  return null;
}
