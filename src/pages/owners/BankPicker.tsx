import { Select } from '../../components/Select';
import { bankOptions, useBanks } from '../../lib/banks';
import { BUILT_IN_BANKS } from '../../../functions/_lib/bankList';

export function BankPicker({ value, onChange, error }: { value: string; onChange: (code: string) => void; error?: string }): JSX.Element {
  const banks = useBanks();
  const list = banks.data?.data ?? BUILT_IN_BANKS;
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <Select showLabel size="md" label="Bank" value={value} onChange={onChange} placeholder="Choose the bank" options={bankOptions(list, value)} />
      {error && <span className="text-meta text-critical">{error}</span>}
      <span className="text-meta text-muted-ink">
        Not on the list? Banks are added under Owners &gt; Banks.{' '}
        {banks.data?.mayEdit && (
          <a href="/owners/banks" target="_blank" rel="noopener noreferrer" className="font-semibold text-gold-ink no-underline max-md:inline-flex max-md:items-center max-md:min-h-11">Open the bank list</a>
        )}
      </span>
    </div>
  );
}
