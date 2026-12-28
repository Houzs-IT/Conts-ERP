import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The New PO header's Project (chew, 16 Dec 2026: "开manual po的时候要可以连接project,就是选project"). Pinned: it is on
// every New PO, not only one from a petty cash receipt, and a project the lines bring cannot be chosen over.
const { useProjectOptions } = vi.hoisted(() => ({
  useProjectOptions: vi.fn(() => ({ isLoading: false, data: { projects: [
    { id: 7, code: 'RN-2612-007', name: 'BLOSSOM A-12-3', customer_name: 'MS LIMA', contract_status: null, planned_handover_date: null, handed_over_at: null, created_at: '2026-12-01', done: false, funding: 'customer' },
  ] } })),
}));
vi.mock('../../conts/projectLimitQueries', () => ({ useProjectOptions, useUnitOptions: () => ({ data: undefined }) }));

import { PurchaseOrderHeaderCard, type PoHeaderProject } from './PurchaseOrderHeaderCard';

afterEach(cleanup);
const show = (project: Partial<PoHeaderProject>) => {
  const onChange = vi.fn();
  const nothing = () => undefined;
  render(
    <PurchaseOrderHeaderCard
      supplierId="" creditorOptions={[]} onCreditorChange={nothing} supplier={null} currency="MYR"
      dates={{ poDate: '2026-12-16', expectedAt: '', supplierDate2: '', supplierDate3: '', supplierDate4: '' }} onDateChange={nothing}
      purchaseLocationId="" warehouseOptions={[]} onPurchaseLocationChange={nothing} notes="" onNotesChange={nothing}
      project={{ value: null, onChange, fromLines: null, hint: 'Leave blank when the purchase is for no project.', ...project }}
    />,
  );
  return onChange;
};

describe('the New PO header’s Project', () => {
  it('is chosen from the list a purchaser can read', () => {
    const onChange = show({});
    fireEvent.focus(screen.getByRole('combobox', { name: 'Project' }));
    fireEvent.click(screen.getByText('MS LIMA'));
    expect(onChange).toHaveBeenCalledWith(7);
    expect(useProjectOptions).toHaveBeenCalledWith('purchaseOrders');
    expect(screen.getByText('Leave blank when the purchase is for no project.')).toBeTruthy();
  });

  it('shows the project the lines bring, with nothing to choose', () => {
    show({ value: 8, fromLines: 'BLOSSOM A-12-3 · RN-2612-007', hint: 'From the sales order.' });
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    const field = screen.getByRole('textbox', { name: 'Project' }) as HTMLInputElement;
    expect([field.value, field.readOnly]).toEqual(['BLOSSOM A-12-3 · RN-2612-007', true]);
    expect(screen.getByText('From the sales order.')).toBeTruthy();
  });
});
