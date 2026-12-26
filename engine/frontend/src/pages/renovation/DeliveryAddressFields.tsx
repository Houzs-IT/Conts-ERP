import { useMemo, type ReactNode } from 'react';
import { ADDRESS_LINE_1_LABEL, ADDRESS_LINE_1_PLACEHOLDER, ADDRESS_LINE_2_LABEL, ADDRESS_LINE_2_PLACEHOLDER } from '../../lib/addressLineCopy';
import { SearchableSelect } from '../../vendor/scm/components/SearchableSelect';
import { StatePicker } from '../../vendor/scm/components/StatePicker';
import { NotOnList } from '../../vendor/scm/components/NotOnList';
import { cityPlaceholder, pickCity, pickState, useAddressCascade } from '../../vendor/scm/lib/address-cascade';
import { countryForState, useLocalities } from '../../vendor/scm/lib/localities-queries';
import type { DeliveryAddress } from './deliveryAddressGap';
import { Field, inputCls } from './shared';

function PickerField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[11.5px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
      {children}
    </div>
  );
}

export function DeliveryAddressFields({ address, onChange }: { address: DeliveryAddress; onChange: (address: DeliveryAddress) => void }) {
  const localities = useLocalities();
  const localityRows = useMemo(() => localities.data ?? [], [localities.data]);
  const { cities } = useAddressCascade(localityRows, address.state, address.city);
  const change = (patch: Partial<DeliveryAddress>) => onChange({ ...address, ...patch });
  const changePlace = ({ state, city }: Pick<DeliveryAddress, 'state' | 'city'>) =>
    change({ state, city, country: countryForState(localityRows, state) ?? (address.country || 'Malaysia') });
  const inputClass = `${inputCls} w-full`;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label={ADDRESS_LINE_1_LABEL} className="sm:col-span-2">
        <input className={inputClass} value={address.address1} placeholder={ADDRESS_LINE_1_PLACEHOLDER} onChange={(event) => change({ address1: event.target.value })} />
      </Field>
      <Field label={ADDRESS_LINE_2_LABEL} className="sm:col-span-2">
        <input className={inputClass} value={address.address2} placeholder={ADDRESS_LINE_2_PLACEHOLDER} onChange={(event) => change({ address2: event.target.value })} />
      </Field>
      <PickerField label="State">
        <StatePicker value={address.state} selectClassName={inputClass} onChange={(state) => changePlace(pickState(state))} />
      </PickerField>
      <PickerField label="City">
        <SearchableSelect className={inputClass} value={address.city} disabled={localities.isLoading} ariaLabel="City"
          placeholder={localities.isLoading ? 'Loading...' : cityPlaceholder(address.state)}
          options={cities.map((city) => ({ value: city, label: city }))} noMatch={(typed) => <NotOnList kind="city" typed={typed} />}
          onChange={(city) => changePlace(pickCity(localityRows, address, city))} />
      </PickerField>
      <Field label="Postcode" className="sm:col-span-2">
        <input className={inputClass} value={address.postcode} inputMode="numeric" autoComplete="postal-code" placeholder="e.g. 05000"
          onChange={(event) => change({ postcode: event.target.value })} />
      </Field>
    </div>
  );
}
