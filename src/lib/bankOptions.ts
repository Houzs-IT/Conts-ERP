import { bankName } from './vocabulary';
import type { BankRow } from '../../functions/_lib/bankList';

export function bankOptions(list: readonly BankRow[], current: string | null | undefined): { value: string; label: string }[] {
  const shown = list.filter(b => b.isActive);
  const options = shown.map(b => ({ value: b.code, label: `${b.name} (${b.code})` }));
  const cur = (current ?? '').trim();
  if (cur && !shown.some(b => b.code === cur)) {
    const name = list.find(b => b.code === cur)?.name ?? bankName(cur);
    options.unshift({ value: cur, label: name && name !== cur ? `${name} (${cur})` : cur });
  }
  return options;
}
