import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApInvoicePaymentsCard } from './ApInvoices';

const pay = (over: Partial<Parameters<typeof ApInvoicePaymentsCard>[0]['payments'][number]> = {}) => ({
  id: 'pv-1', pvNumber: 'TC-HPV-2612-001', voucherDate: '2026-12-02', status: 'POSTED', amountSen: 113000, voucherTotalSen: 113000, ...over,
});

describe('the AP invoice Payments card', () => {
  it('lists each voucher that pays the bill, with a link to open it', () => {
    render(<MemoryRouter><ApInvoicePaymentsCard payments={[pay()]} paidSen={113000} /></MemoryRouter>);
    expect(screen.getByText('TC-HPV-2612-001')).toBeTruthy();
    expect(screen.getByText(/1 voucher · paid/)).toBeTruthy();
    const view = screen.getByRole('link', { name: 'View payment voucher TC-HPV-2612-001' });
    expect(view.getAttribute('href')).toBe('/scm/payment-vouchers/pv-1');
  });

  it('shows the voucher total when the voucher pays other bills too', () => {
    render(<MemoryRouter><ApInvoicePaymentsCard payments={[pay({ amountSen: 50000, voucherTotalSen: 163000 })]} paidSen={50000} /></MemoryRouter>);
    expect(screen.getByText(/voucher total/)).toBeTruthy();
  });

  it('says so when nothing has paid the bill', () => {
    render(<MemoryRouter><ApInvoicePaymentsCard payments={[]} paidSen={0} /></MemoryRouter>);
    expect(screen.getByText('No payment voucher pays this bill yet.')).toBeTruthy();
    expect(screen.getByText('Not paid yet')).toBeTruthy();
  });

  it('sends what owners are owed to the Unit report', () => {
    render(<MemoryRouter><ApInvoicePaymentsCard payments={[]} paidSen={0} byUnit /></MemoryRouter>);
    expect(screen.getByText('No payment voucher pays this bill yet. Tick the units on the Unit report and press Paid there.')).toBeTruthy();
  });
});
