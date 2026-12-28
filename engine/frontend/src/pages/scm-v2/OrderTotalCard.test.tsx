import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderTotalCard } from './soDetailParts';

const header = { currency: 'MYR', status: 'CONFIRMED' } as Parameters<typeof OrderTotalCard>[0]['header'];
const statusShown = { tone: 'neutral' as const, blurb: '' };

describe('order total card (owner wording, 25 Dec 2026)', () => {
  it('splits line discounts ("Discount") from the whole-document one ("Total discount")', () => {
    render(<OrderTotalCard header={header} statusShown={statusShown} subtotalSen={100_000} discountSen={15_000} totalDiscountSen={10_000} totalSen={85_000} />);
    expect(screen.getByText('Discount').nextElementSibling?.textContent).toMatch(/50\.00/);
    expect(screen.getByText('Total discount').nextElementSibling?.textContent).toMatch(/100\.00/);
  });

  it('shows no line row when only the whole document is discounted, and never "-0.00"', () => {
    const { container } = render(<OrderTotalCard header={header} statusShown={statusShown} subtotalSen={100_000} discountSen={-0} totalDiscountSen={-0} totalSen={100_000} />);
    expect(screen.queryByText('Discount')).toBeNull();
    expect(container.textContent).not.toMatch(/-0\.00/);
  });
});
