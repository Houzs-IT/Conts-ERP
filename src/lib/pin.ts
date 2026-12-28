export const hasRealEmail = (email: string): boolean => !email.toLowerCase().endsWith('@no-email.invalid');

/** 111111, 123456, 987654 and the like: refused as a PIN. */
export const easyPin = (p: string): boolean => /^(\d)\1{5}$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p);

export const pinPolicy = (p: string): { label: string; ok: boolean }[] => [
  { label: 'Exactly 6 digits', ok: /^\d{6}$/.test(p) },
  { label: 'Not easy to guess, like 111111 or 123456', ok: /^\d{6}$/.test(p) && !easyPin(p) },
];

export const PIN_INPUT = { inputMode: 'numeric', style: { letterSpacing: '0.3em', fontVariantNumeric: 'tabular-nums' } } as const;
export const digitsOnly = (v: string): string => v.replace(/\D/g, '').slice(0, 6);
