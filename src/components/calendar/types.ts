import type { BookingChannel, ReservationState } from '../../lib/types';

export interface CalendarUnit { id: string; unitNumber: string; propertyId?: string; propertyName: string; channels?: BookingChannel[];
  linked?: BookingChannel[];
  channex?: 'connected' | 'disconnected' | 'hostplatform' | 'none' }

export interface CalendarBlock {
  id: string; unitId: string; channel: BookingChannel; state: ReservationState;
  guestName: string; checkIn: string; checkOut: string; grossBookingValue: number;
  channelFee?: number; ref: string | null; reason: string | null;
  blockReason?: string | null;
  sample?: 'demo' | 'shadow';
  moved?: { side: 'from' | 'to'; on: string; building: string; unit: string;
    stay: { checkIn: string; checkOut: string; grossBookingValue: number; channelFee: number } };
}

export const movedLine = (m: NonNullable<CalendarBlock['moved']>, unitLabel: string, day: (d: string) => string) =>
  `Moved ${m.side === 'from' ? 'to' : 'from'} ${unitLabel} on ${day(m.on)}`;

export const selectCls = 'px-2.5 py-0 font-sans text-ink bg-card border border-solid border-line rounded-control outline-none cursor-pointer';
