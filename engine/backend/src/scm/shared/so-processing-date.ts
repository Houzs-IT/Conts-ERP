export const SO_PROCESSING_DATE_COLUMN = 'processing_date' as const;

export const SO_PROCESSING_DATE_PAYLOAD_KEY = 'processingDate' as const;

export const SO_PROCESSING_DATE_LEGACY_COLUMNS: readonly string[] = [
  'internal_expected_dd',
];

export const SO_HEADER_LEGACY_PAYLOAD_KEYS: Readonly<Record<string, string>> = {
  internalExpectedDd: SO_PROCESSING_DATE_PAYLOAD_KEY,
};

export const SO_PROCESSING_DATE_AC_UDF = 'PDate' as const;

export const SO_TARGET_DATE_RETIREMENT_BLOCKED = true as const;

export const SO_PROCESSING_DATE_MEANING =
  'the date this order is RELEASED FOR PURCHASING TO ORDER GOODS' as const;

export function canonicaliseSoHeaderChanges<T>(
  changes: Record<string, T> | null | undefined,
  aliases: Readonly<Record<string, string>> = SO_HEADER_LEGACY_PAYLOAD_KEYS,
): Record<string, T> | null {
  if (changes == null) return null;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(changes)) {
    const target = Object.prototype.hasOwnProperty.call(aliases, k) ? aliases[k] : k;
    if (target !== k && Object.prototype.hasOwnProperty.call(changes, target)) continue;
    out[target] = v;
  }
  return out;
}

export const SO_DATE_PAIR_REFUSAL = {
  error: 'processing_delivery_must_pair',
  reason: 'Processing Date and Delivery Date must be set together (or both left empty).',
} as const;

export type SoDatePairFacts = {
  nextProc: string | null;
  nextDeliv: string | null;
  origProc: string | null;
  origDeliv: string | null;
};

export const soDateDay = (v: unknown): string => {
  if (v == null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v).trim().slice(0, 10);
};

export const soDateYmd = (v: unknown): string | null => {
  const ymd = soDateDay(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd : null;
};

export function soDatePairRefusal(
  facts: SoDatePairFacts,
): typeof SO_DATE_PAIR_REFUSAL | null {
  const present = (v: unknown): boolean => String(v ?? '').trim() !== '';
  if (present(facts.nextProc) === present(facts.nextDeliv)) return null;
  const unchanged =
    soDateYmd(facts.nextProc) === soDateYmd(facts.origProc) &&
    soDateYmd(facts.nextDeliv) === soDateYmd(facts.origDeliv) &&
    present(facts.nextProc) === present(facts.origProc) &&
    present(facts.nextDeliv) === present(facts.origDeliv);
  return unchanged ? null : SO_DATE_PAIR_REFUSAL;
}

export function soDatePairCascadeColumns(i: {
  procCleared: boolean;
  delivInPatch: boolean;
  origDeliv: string | null;
}): readonly string[] {
  if (!i.procCleared || i.delivInPatch) return [];
  return soDateYmd(i.origDeliv) ? ['customer_delivery_date'] : [];
}

export function readSoProcessingDateFromBody(
  body: Record<string, unknown> | null | undefined,
  aliases: Readonly<Record<string, string>> = SO_HEADER_LEGACY_PAYLOAD_KEYS,
): string | null {
  if (body == null) return null;
  const pick = (k: string): string | null => {
    const v = body[k];
    return typeof v === 'string' && v.trim() !== '' ? v : null;
  };
  const canonical = pick(SO_PROCESSING_DATE_PAYLOAD_KEY);
  if (canonical) return canonical;
  for (const [legacy, target] of Object.entries(aliases)) {
    if (target !== SO_PROCESSING_DATE_PAYLOAD_KEY) continue;
    const v = pick(legacy);
    if (v) return v;
  }
  return null;
}


