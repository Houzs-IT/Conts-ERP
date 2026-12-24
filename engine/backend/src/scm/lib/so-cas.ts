export type SoCasGraceWindow = { until?: string | null; now?: number };

export function soCasGraceOpen(window?: SoCasGraceWindow): boolean {
  const raw = window?.until;
  if (!raw) return false;
  const until = Date.parse(String(raw));
  if (!Number.isFinite(until)) return false;
  return (window?.now ?? Date.now()) < until;
}

export const soCasGrace = (c: any): SoCasGraceWindow => ({
  until: (c?.env?.SO_CAS_GRACE_UNTIL as string | undefined) ?? null,
});

export type PaymentVersionGuard =
  | { ok: true; version: number; grace?: true }
  | { ok: false; status: 409 | 428; body: { error: string; currentVersion: number } };

export function paymentVersionGuard(
  candidate: unknown,
  currentVersion: number,
  grace?: SoCasGraceWindow,
): PaymentVersionGuard {
  const version = Number(candidate);
  if (!Number.isInteger(version) || version < 1) {
    if (soCasGraceOpen(grace)) return { ok: true, version: currentVersion, grace: true };
    return {
      ok: false,
      status: 428,
      body: { error: 'payment_version_required', currentVersion },
    };
  }
  if (version !== currentVersion) {
    return {
      ok: false,
      status: 409,
      body: { error: 'payment_version_conflict', currentVersion },
    };
  }
  return { ok: true, version };
}
