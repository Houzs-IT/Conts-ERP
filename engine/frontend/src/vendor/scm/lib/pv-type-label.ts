export type PvPurpose = 'SUPPLIER_PAYMENT' | 'FREIGHT' | 'OTHER' | 'CUSTOMER_REFUND';

export const isRefundPurpose = (purpose: string | null | undefined): boolean => purpose === 'CUSTOMER_REFUND';

export const pvTypeLabel = (purpose: string | null | undefined): 'AP Payment' | 'Payment Voucher' | 'Customer Refund' =>
  purpose === 'SUPPLIER_PAYMENT' ? 'AP Payment' : isRefundPurpose(purpose) ? 'Customer Refund' : 'Payment Voucher';

export const pvTypeOf = (purpose: string | null | undefined): 'SUPPLIER_PAYMENT' | 'OTHER' =>
  purpose === 'SUPPLIER_PAYMENT' ? 'SUPPLIER_PAYMENT' : 'OTHER';
