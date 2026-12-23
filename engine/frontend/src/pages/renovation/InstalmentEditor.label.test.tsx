// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InstalmentEditor } from './DocParts';

// CONTS-0125: the quotation's payment terms button says "Add payment", not "Add instalment".
describe('quotation payment terms button (CONTS-0125)', () => {
  it('reads "Add payment" and adds a row when clicked', () => {
    const onChange = vi.fn();
    render(<InstalmentEditor rows={[]} onChange={onChange} terms={[]} totalSen={100000} />);
    expect(screen.queryByRole('button', { name: /add instalment/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /add payment/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toHaveLength(1);
  });
});
