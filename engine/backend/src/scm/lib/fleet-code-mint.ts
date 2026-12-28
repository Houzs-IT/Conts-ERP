const PAD = 3;

const PAD_BY_PREFIX: Record<string, number> = { BD: 4, WO: 4 };

export function nextCode(prefix: string, existing: readonly (string | null | undefined)[]): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let highest = 0;
  for (const raw of existing) {
    const m = re.exec(String(raw ?? '').trim());
    if (!m) continue;
    const n = Number(m[1]);
    if (Number.isSafeInteger(n) && n > highest) highest = n;
  }
  return `${prefix}-${String(highest + 1).padStart(PAD_BY_PREFIX[prefix.toUpperCase()] ?? PAD, '0')}`;
}

export function isMintedShape(prefix: string, code: string | null | undefined): boolean {
  return new RegExp(`^${prefix}-\\d+$`, 'i').test(String(code ?? '').trim());
}

export const CODE_PREFIX = {
  DRIVER: 'DRV',
  HELPER: 'HLP',
  THREEPL: '3PL',
  WORKSHOP: 'WS',
  BREAKDOWN: 'BD',
  WORK_ORDER: 'WO',
} as const;
