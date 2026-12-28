import { useState } from 'react';
import { ChoiceChips } from '../../components/ChoiceChips';
import { ComboSelect, type SelectOption } from '../../components/Select';
import { ClaimBankFields, NO_BANK, useSavedBank } from '../../components/ops/ClaimBankFields';
import { NOT_LISTED, paidTo, type ClaimBank, type Payee } from '../../lib/claimBank';
import { usePortalText } from '../../lib/portalI18n';
import { useApi } from '../../lib/useApi';
import { ClaimSection, GridRow, RowHelp } from './FormLayout';

/** Who finance's transfer goes to. The person's own account starts from their saved details, as the phone's Direct Claim
 *  to Me does (chew, 23 Nov 2026). Someone else's (chew, 16 Dec 2026: KENG hands claims in for others, most of them for
 *  Mr Ledge Willow Larch) is chosen by name when their account is saved, or typed. The two accounts are kept apart, so one
 *  person's number is never sent with another's name. */
export function usePaidBackTo(isTransfer: boolean) {
  const [ownBank, setOwnBank] = useSavedBank(isTransfer);
  const [otherBank, setOtherBank] = useState<ClaimBank>(NO_BANK);
  const [someoneElse, setSomeoneElse] = useState(false);
  const [payeeId, setPayeeId] = useState('');
  const [wrong, setWrong] = useState<keyof ClaimBank | 'payee' | null>(null);
  const names = useApi<{ payees: Payee[] }>(isTransfer && someoneElse ? '/claims/payees' : null);
  const payees = names.data?.payees ?? [];
  const bank = someoneElse ? otherBank : ownBank;
  const paid = paidTo({ someoneElse, payees, payeeId, bank });
  return {
    someoneElse, payees, payeeId, bank, wrong,
    /** The names are asked for and not here yet; when they cannot be read, the account is typed. */
    isReading: someoneElse && !names.data && !names.error,
    /** For the summary: who it goes to, as far as it is filled in. */
    shownName: !someoneElse ? 'You' : paid.ok ? paid.name : otherBank.accountName.trim() || 'Someone else',
    choose: (other: boolean) => { setSomeoneElse(other); setWrong(null); },
    pick: (userId: string) => { setPayeeId(userId); setWrong(null); },
    type: (field: keyof ClaimBank, value: string) => {
      (someoneElse ? setOtherBank : setOwnBank)(b => ({ ...b, [field]: value }));
      if (wrong === field) setWrong(null);
    },
    /** What the claim sends, or null with the field that is wrong marked. */
    check: () => { setWrong(paid.ok ? null : paid.wrong); return paid; },
  };
}
export type PaidBackToState = ReturnType<typeof usePaidBackTo>;

export function PaidBackTo({ to }: { to: PaidBackToState }) {
  const t = usePortalText();
  const byName = to.someoneElse && (to.payees.length > 0 || to.isReading);
  const payee = to.payees.find(p => p.userId === to.payeeId);
  const options: SelectOption[] = [
    ...to.payees.map(p => ({ value: p.userId, label: p.accountName ? `${p.name} (${p.accountName})` : p.name })),
    { value: NOT_LISTED, label: 'Not on the list: type the account', group: 'Someone else' },
  ];
  return (
    <ClaimSection title="Paid back to" hint={to.someoneElse ? 'The person who paid: the whole claim goes to them' : 'Your saved account; change it for this claim if needed'}>
      <ChoiceChips label="Whose account" value={to.someoneElse ? 'other' : 'mine'} onChange={v => to.choose(v === 'other')}
        options={[{ value: 'mine', label: 'Mine' }, { value: 'other', label: 'Someone else\'s' }]} />
      {byName && (
        <div className="flex flex-col gap-1.5 sm:max-w-[calc(50%-6px)]">
          <ComboSelect label="Who paid" value={to.payeeId} onChange={to.pick} options={options} placeholder={to.isReading ? 'Reading the names' : 'Choose the person'} />
          {to.wrong === 'payee' && <span className="text-meta text-danger">Choose who paid.</span>}
        </div>
      )}
      {byName && payee && <RowHelp>Finance transfers it to the bank account saved for {payee.name}.</RowHelp>}
      {(!byName || to.payeeId === NOT_LISTED) && (
        <GridRow className="sm:[&>span]:col-span-3">
          <ClaimBankFields bank={to.bank} wrong={to.wrong === 'payee' ? null : to.wrong} t={t} onChange={to.type} />
        </GridRow>
      )}
    </ClaimSection>
  );
}
