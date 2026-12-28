export type PaymentMethodCode = 'merchant' | 'transfer' | 'installment' | 'cash';

export const PAYMENT_METHOD_CODES = ['merchant', 'transfer', 'installment', 'cash'] as const;

/** LOCKED L1 method VALUE (immutable key) → internal code. THREE rows only
 *  (Merchant / Online / Cash) — these are the protected core payment methods
 *  (isCorePaymentMethodRow keys off this map). 'Installment' is deliberately
 *  ABSENT: it is no longer a top-level method (it is the plan under Merchant),
 *  so its L1 so_dropdown_options row is unprotected and can be deactivated.
 *  'Online' → 'transfer' is historical: the ledger enum predates the
 *  maintenance cascade (migration 0083) and renaming stored methods would
 *  orphan Finance data. */
export const PAYMENT_METHOD_VALUE_TO_CODE: Readonly<Record<string, PaymentMethodCode>> = {
  Merchant: 'merchant',
  Online:   'transfer',
  Cash:     'cash',
};

export const PAYMENT_METHOD_CODE_TO_VALUE: Readonly<Record<PaymentMethodCode, string>> = {
  merchant:    'Merchant',
  transfer:    'Online',
  installment: 'Installment',
  cash:        'Cash',
};

export const PAYMENT_METHOD_DEFAULT_LABELS: Readonly<Record<PaymentMethodCode, string>> = {
  merchant:    'Merchant',
  transfer:    'Bank transfer / DuitNow',
  installment: 'Installment',
  cash:        'Cash',
};

export const paymentMethodCodeForValue = (value: string): PaymentMethodCode | null =>
  PAYMENT_METHOD_VALUE_TO_CODE[value] ?? null;

export const PAYMENT_METHOD_CORE_VALUES: readonly string[] = [
  'Merchant', 'Online', 'Cash', 'Installment',
];

/** True when this (category, value) pair is one of the four locked core
 *  payment-method rows (Merchant / Online / Cash / Installment) — the API
 *  refuses to delete/deactivate these and the maintenance UIs render them with
 *  the lock affordance. */
export const isCorePaymentMethodRow = (category: string, value: string): boolean =>
  category === 'payment_method' && PAYMENT_METHOD_CORE_VALUES.includes(value);
