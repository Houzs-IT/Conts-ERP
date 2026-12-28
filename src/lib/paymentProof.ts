/** Finance's payment proof (the bank slip, the receipt) shows on My claims once a voucher paying the request is posted,
 *  the same rule as the engine's paid-files (conts/payment-request-routes.ts proofVouchers). Walk W5-7, 26 Dec 2026: a
 *  draft voucher's file read "Payment proof from finance" while the request still waited for payment. */
export const hasPaymentProof = (request: { vouchers: ReadonlyArray<{ status: string }> }): boolean =>
  request.vouchers.some(v => v.status === 'POSTED');
