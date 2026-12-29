const GROUPED_NUMBER_PATTERN = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const AMOUNT_LIMIT = 1e8;

export function parseTypedAmount(typedText: string): { amount: number | null; message: string } {
  const trimmedText = typedText.trim();
  if (!trimmedText) return { amount: null, message: '' };
  if (trimmedText.includes(',') && !GROUPED_NUMBER_PATTERN.test(trimmedText)) return { amount: null, message: 'Use a full stop for decimals, like 2.5.' };
  const amount = Number(trimmedText.replaceAll(',', ''));
  if (!Number.isFinite(amount)) return { amount: null, message: 'Type a number, like 24.' };
  if (amount < 0) return { amount: null, message: 'The number cannot be negative.' };
  return amount < AMOUNT_LIMIT ? { amount, message: '' } : { amount: null, message: 'Type a smaller number.' };
}
