// Conts only: what Cancel asks on a payment voucher, on the list and on the voucher (chew, 21 Dec 2026: one purchase is
// paid once). Paid vouchers were cancelled so that the purchase could be booked again as one bill, and the whole bill was
// then asked for, though only the difference was still owed. Cancelling takes a payment out of the books; it does not
// bring the money back from the supplier, so the question says so.
import { fmtMoneySen } from '../vendor/shared/format';
import type { ConfirmOpts } from '../vendor/scm/components/ConfirmDialog';

export function cancelVoucherAsk(v: { pv_number: string; status: string; total_sen?: number | null; currency?: string | null }): ConfirmOpts {
  const body = v.status === 'POSTED'
    ? `The payment comes out of the books, and what it paid goes back to unpaid. The money does not come back: if the bank has already paid the ${fmtMoneySen(Number(v.total_sen ?? 0), v.currency ?? 'MYR')}, enter that payment again and pay only what is still owed.`
    : 'Nothing was posted for it, so the books do not change.';
  return { title: `Cancel voucher ${v.pv_number}?`, body, confirmLabel: 'Cancel voucher', danger: true };
}
