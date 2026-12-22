import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// CONTS-0138 (Hub, 22 Dec 2026): Expected Delivery can be ASAP when the buyer
// does not know the date yet. Ticked, the date input gives way to a read-only
// ASAP; unticked, the date input is back, as before.
vi.mock('../../conts/projectLimitQueries', () => ({
  useProjectOptions: () => ({ isLoading: false, data: { projects: [] } }),
  useUnitOptions: () => ({ data: undefined }),
}));

import { PurchaseOrderHeaderCard } from './PurchaseOrderHeaderCard';

afterEach(cleanup);

function show(expectedAsap: boolean) {
  const onExpectedAsapChange = vi.fn();
  const nothing = () => undefined;
  render(
    <PurchaseOrderHeaderCard
      supplierId="" creditorOptions={[]} onCreditorChange={nothing} supplier={null} currency="MYR"
      dates={{ poDate: '2026-12-22', expectedAt: '', supplierDate2: '', supplierDate3: '', supplierDate4: '' }}
      onDateChange={nothing}
      purchaseLocationId="" warehouseOptions={[]} onPurchaseLocationChange={nothing} notes="" onNotesChange={nothing}
      project={{ value: null, onChange: nothing, fromLines: null, hint: '' }}
      expectedAsap={expectedAsap} onExpectedAsapChange={onExpectedAsapChange}
    />,
  );
  return onExpectedAsapChange;
}

describe('the New PO header’s Expected Delivery ASAP option', () => {
  it('offers an ASAP tick box beside the date', () => {
    show(false);
    expect(screen.getByRole('checkbox', { name: 'ASAP' })).toBeTruthy();
  });

  it('reports the tick to the page', () => {
    const onExpectedAsapChange = show(false);
    fireEvent.click(screen.getByRole('checkbox', { name: 'ASAP' }));
    expect(onExpectedAsapChange).toHaveBeenCalledWith(true);
  });

  it('shows ASAP in place of the date when ticked', () => {
    show(true);
    expect(screen.getByRole('checkbox', { name: 'ASAP' })).toHaveProperty('checked', true);
    expect((screen.getByLabelText('Expected Delivery') as HTMLInputElement).value).toBe('ASAP');
  });

  it('keeps the date input when not ticked', () => {
    show(false);
    expect(screen.getByLabelText('Expected Delivery').getAttribute('readonly')).toBeNull();
    expect(screen.queryByDisplayValue('ASAP')).toBeNull();
  });
});
