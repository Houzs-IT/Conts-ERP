/* Experience walk W1-9: a saved quotation showed "Valid until - Not set", "Attention -", "Prepared by -", "Payment -"
   and "Last amended - Not set". Valid until had no box anywhere, Last amended never filled, and a quotation takes no
   payment. The quotation's details card now has Valid until; its Last amended is the day of the last save (the server
   sets it, so the box is not typed); and the quotation's Order info has no Payment cell. */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { DocHeader } from '../../lib/renovation/api';
import { HeaderForm } from '../renovation/DocParts';
import { RenovationOrderInfoCells } from './RenovationSoOrderInfo';

const header: DocHeader = {
  printFormat: 'AMOUNT', attention: '', customerName: 'Mr Tan', building: 'Ava', unitNo: 'A-1', preparedBy: '', docDate: '2026-12-01',
  lastAmended: null, validUntil: null, intro: null, termsNote: '', termTemplateId: null, docDiscountSen: 0, docDiscountLabel: '', promoLines: [],
};

describe('a quotation\'s details', () => {
  it('has a Valid until box, and Attention and Prepared by', () => {
    const onChange = vi.fn();
    render(<HeaderForm header={header} onChange={onChange} brands={[]} brandId={null} partyElsewhere discountAsLine quotation />);
    fireEvent.change(screen.getByLabelText('Valid until'), { target: { value: '2027-01-31' } });
    expect(onChange).toHaveBeenCalledWith({ validUntil: '2027-01-31' });
    expect(screen.getByLabelText('Attention')).toBeTruthy();
    expect(screen.getByLabelText('Prepared by')).toBeTruthy();
  });

  it('Last amended is filled by the save, not typed', () => {
    const { rerender } = render(<HeaderForm header={header} onChange={() => {}} brands={[]} brandId={null} partyElsewhere discountAsLine quotation />);
    const box = screen.getByLabelText(/Last amended/) as HTMLInputElement;
    expect(box.readOnly).toBe(true);
    expect(box.value).toBe('Not set');
    expect(screen.getByText('Filled in each time the quotation is saved')).toBeTruthy();
    rerender(<HeaderForm header={{ ...header, lastAmended: '2026-12-26' }} onChange={() => {}} brands={[]} brandId={null} partyElsewhere discountAsLine quotation />);
    expect((screen.getByLabelText(/Last amended/) as HTMLInputElement).value).not.toBe('Not set');
  });

  it('a contract keeps its typed Last amended and has no Valid until', () => {
    render(<HeaderForm header={header} onChange={() => {}} brands={[]} brandId={null} />);
    expect((screen.getByLabelText('Last amended') as HTMLInputElement).type).toBe('date');
    expect(screen.queryByLabelText('Valid until')).toBeNull();
  });
});

describe('Order info', () => {
  const info = { building: 'Ava', unitNo: 'A-1', propertyType: '', layoutLabel: '', bedrooms: null, bathrooms: null, builtUpSqft: null, landAreaSqft: null, landSize: '' };
  it('a quotation has no Payment cell; a sales order keeps it', () => {
    const { unmount } = render(<MemoryRouter><RenovationOrderInfoCells info={info} project={null} /></MemoryRouter>);
    expect(screen.queryByText('Payment')).toBeNull();
    unmount();
    render(<MemoryRouter><RenovationOrderInfoCells info={info} project={null} payment={null} /></MemoryRouter>);
    expect(screen.getByText('Payment')).toBeTruthy();
  });
});
