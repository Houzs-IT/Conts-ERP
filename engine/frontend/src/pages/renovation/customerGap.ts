import { customerPhoneForSo } from './customerPhoneForSo';

export function customerGap(customerName: string, customerPhone: string | null): string | null {
  const isPhoneWrong = customerPhone !== null && !customerPhoneForSo(customerPhone);
  if (!customerName.trim()) return isPhoneWrong ? 'Enter the customer name and a valid phone number.' : 'Enter the customer name.';
  return isPhoneWrong ? 'Enter a valid phone number.' : null;
}
