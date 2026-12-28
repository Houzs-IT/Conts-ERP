export interface FlagPunch { clockOutAt: string | null; forgotOut: boolean; hours: number }

export function hoursFlag(enteredTotal: number, standard: number, punch: FlagPunch | null | undefined): 'OT' | 'short' | null {
  if (enteredTotal > standard) return 'OT';
  const punched = punch && !punch.forgotOut && punch.clockOutAt ? punch.hours : null;
  const judged = punched ?? enteredTotal;
  return judged > 0 && judged < standard ? 'short' : null;
}
