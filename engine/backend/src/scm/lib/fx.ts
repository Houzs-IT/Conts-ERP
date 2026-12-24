// ----------------------------------------------------------------------------
// fx.ts — multi-currency helpers for the procure-to-pay money path.
// Ported verbatim from 2990 apps/api/src/lib/fx.ts (migrations 0188/0190/0193).
//
// Three documents carry an exchange rate (MYR per 1 unit of the doc's currency):
//   · purchase_invoices.exchange_rate — converts the AP journal entry to MYR at
//     GL-post time.
//   · grns.exchange_rate — converts the inventory IN unit cost (the FIFO lot) to
//     MYR at receive time.
//   · payment_vouchers.exchange_rate — converts the PV's cash-out GL post to MYR.
//
// MYR is ALWAYS rate 1; a foreign rate must be a finite number > 0, else it falls
// back to 1 so a malformed rate can NEVER zero out the money. rate = 1 ⇒ toMyrSen
// is a byte-for-byte NO-OP (round(x*1) === x for an integer sen amount), so every
// existing all-MYR Houzs flow is unchanged.
// ----------------------------------------------------------------------------

export function normalizeCurrency(raw: unknown): string {
  const s = String(raw ?? '').trim().toUpperCase();
  return s || 'MYR';
}

/**
 * Normalise an incoming exchange rate against a currency, for WRITE paths
 * (GRN / PI / PV create + update). MYR forces 1; a foreign rate must be finite > 0
 * (else 1). Returns a JS number; PostgREST stores it into numeric(14,6).
 */
export function normalizeExchangeRate(raw: unknown, currency: string): number {
  if (String(currency).toUpperCase() === 'MYR') return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * Guard a rate READ back from the DB (numeric → string|number|null). A missing /
 * non-positive / non-finite rate degrades to 1 — never zero out the money. MYR
 * rows always store 1 (enforced on write), so this only ever matters for a
 * malformed foreign rate.
 */
export function safeRate(raw: unknown): number {
  const n = Number(raw ?? 1);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function toMyrSen(foreignSen: number, rate: unknown): number {
  return Math.round(Number(foreignSen ?? 0) * safeRate(rate));
}

export async function masterRateForCurrency(
  sb: { from: (t: string) => any },
  currency: string,
): Promise<number> {
  if (normalizeCurrency(currency) === 'MYR') return 1;
  const code = normalizeCurrency(currency);
  try {
    const { data } = await sb.from('currencies')
      .select('rate_to_myr').eq('code', code).maybeSingle();
    const r = (data as { rate_to_myr?: string | number | null } | null)?.rate_to_myr;
    return safeRate(r);
  } catch {
    return 1;
  }
}
