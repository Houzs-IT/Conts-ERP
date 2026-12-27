import { CHANNEL } from './vocabulary';
import type { BookingChannel } from './types';

/** Where the Reviews headline count came from, so it never counts a source the screen does not name (walk W7-12: "6
 *  reviews" beside an Airbnb card of 2 and a Booking.com card of 2; the other 2 were Agoda's). Airbnb and Booking.com
 *  always have their own cards; every other channel with reviews gets one too. */
export interface ChannelReviews { channel: string; reviews: number; average: number | null }

export const CARD_CHANNELS = ['airbnb', 'booking_com'] as const;

export const channelName = (channel: string): string => CHANNEL[channel as BookingChannel]?.label ?? channel;

/** The channels beyond Airbnb and Booking.com that have reviews, most reviews first. */
export const otherReviewChannels = (channels: readonly ChannelReviews[]): ChannelReviews[] =>
  channels.filter(c => !(CARD_CHANNELS as readonly string[]).includes(c.channel) && c.reviews > 0);

/** "Airbnb and Booking.com", or "Airbnb, Booking.com and Agoda" when Agoda reviews count in the total too. */
export function reviewSourcesText(channels: readonly ChannelReviews[]): string {
  const names = [...CARD_CHANNELS.map(channelName), ...otherReviewChannels(channels).map(c => channelName(c.channel))];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
}
