import { useBankSetup } from './bank-queries';

export const BankAccountTabs = ({ codes, value, onChange, ariaLabel }: {
  codes: string[];
  value: string | null;
  onChange: (code: string) => void;
  ariaLabel: string;
}) => {
  const setup = useBankSetup();
  if (codes.length === 0) return null;
  const labelOf = (code: string): string => {
    const a = setup.data?.accounts.find((x) => x.account_code === code);
    return a ? `${a.bank_code} · ${code}` : code;
  };
  return (
    <div role="tablist" aria-label={ariaLabel}
      style={{ display: 'inline-flex', border: '1px solid var(--border-weak, #e3e1da)', borderRadius: 6, overflow: 'hidden' }}>
      {codes.map((code) => (
        <button key={code} type="button" role="tab" aria-selected={value === code} onClick={() => onChange(code)}
          style={{
            padding: '4px 12px', fontSize: 'var(--fs-12)', border: 'none', cursor: 'pointer',
            background: value === code ? 'var(--c-ink, #221f20)' : 'transparent',
            color: value === code ? '#fff' : 'inherit',
          }}>
          {labelOf(code)}
        </button>
      ))}
    </div>
  );
};

export const currentAccount = (codes: string[], picked: string | null): string | null =>
  picked != null && codes.includes(picked) ? picked : (codes.at(0) ?? null);
