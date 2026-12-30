/** The delivery date a Sales Order list shows: the date Delivery Planning scheduled, else the date the customer asked for.
 *  Same rule as the delivery board; the customer's own date is never overwritten. */
export function shownDeliveryDate(row: { amended_delivery_date?: string | null; customer_delivery_date: string | null }): string | null {
  const scheduled = (row.amended_delivery_date ?? '').trim();
  return scheduled !== '' ? scheduled : row.customer_delivery_date;
}
