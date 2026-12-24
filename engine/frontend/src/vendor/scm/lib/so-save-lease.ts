export const soSaveEndFields = (leaseToken: string | null): Record<string, unknown> =>
  leaseToken ? { lineWriteLeaseToken: leaseToken, completeLineWrites: true } : {};

export const soVersionAfter = (answer: unknown, kept: number | undefined): number | undefined => {
  const named = Number((answer as { version?: unknown } | null | undefined)?.version);
  return Number.isInteger(named) && named >= 1 ? named : kept;
};
