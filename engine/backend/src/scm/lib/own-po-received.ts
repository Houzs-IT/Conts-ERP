/** Units a bound line's own purchase orders received that are still here for it: what already went out to the customer
 *  is gone. Counted whole, a line of 2 with 1 received and that 1 delivered read "ready" for the unit that never came,
 *  and MRP never asked to buy it. */
export const ownReceivedLeft = (received: number, delivered: number): number => Math.max(0, received - Math.max(0, delivered));
