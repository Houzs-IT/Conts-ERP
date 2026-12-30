import { expect, it } from 'vitest';
import { shownDeliveryDate } from './shown-delivery-date';

it('shows the scheduled date once planning set one, else the date the customer asked for', () => {
  expect(shownDeliveryDate({ customer_delivery_date: '2026-12-03', amended_delivery_date: '2026-12-10' })).toBe('2026-12-10');
  expect(shownDeliveryDate({ customer_delivery_date: '2026-12-03', amended_delivery_date: null })).toBe('2026-12-03');
  expect(shownDeliveryDate({ customer_delivery_date: '2026-12-03' })).toBe('2026-12-03');
  expect(shownDeliveryDate({ customer_delivery_date: null, amended_delivery_date: '' })).toBeNull();
});
