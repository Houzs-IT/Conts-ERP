export interface ReopenStageOption {
  value: string;
  label: string;
}

export const REOPEN_STAGE_OPTIONS: readonly ReopenStageOption[] = [
  { value: "under_verification", label: "Verify (inspect the new problem)" },
  { value: "pending_solution", label: "Solution (decide the fix)" },
  { value: "pending_review", label: "Review (start from the top)" },
];
