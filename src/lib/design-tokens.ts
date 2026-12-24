import { extendTailwindMerge } from 'tailwind-merge';
import type { Tone, BookingChannel } from './types';

export interface SemanticStyle { text: string; bg: string; border: string; dot: string; hex: string }

export const TONE: Record<Tone, SemanticStyle> = {
  success: { text: 'text-success', bg: 'bg-success-bg', border: 'border-success-line', dot: 'bg-success-line', hex: '#276B46' },
  warning: { text: 'text-warning', bg: 'bg-warning-bg', border: 'border-warning-line', dot: 'bg-warning-line', hex: '#8A5A12' },
  critical: { text: 'text-danger', bg: 'bg-danger-bg', border: 'border-danger-line', dot: 'bg-danger-line', hex: '#B23A3A' },
  info: { text: 'text-info', bg: 'bg-info-bg', border: 'border-info-line', dot: 'bg-info-line', hex: '#2B5C9E' },
  neutral: { text: 'text-neutral', bg: 'bg-neutral-bg', border: 'border-neutral-line', dot: 'bg-neutral-line', hex: '#5C6155' },
};

export const CHANNEL_META: Record<BookingChannel, { label: string; hex: string; tint: string; ink: string }> = {
  airbnb:            { label: 'Airbnb',      hex: '#FF5A5F', tint: '#FFF0F0', ink: '#B3383C' },
  booking_com:       { label: 'Booking.com', hex: '#003B95', tint: '#EAF0FA', ink: '#003B95' },
  agoda:             { label: 'Agoda',       hex: '#5C2D91', tint: '#F2ECF9', ink: '#4A2475' },
  direct:            { label: 'Direct',      hex: '#C8A46A', tint: '#FBF7F0', ink: '#8A6A2F' },
  maintenance_block: { label: 'Block',       hex: '#C2413B', tint: '#FCECEB', ink: '#A8352F' },
  owner_stay:        { label: 'Owner stay',  hex: '#706D67', tint: '#FAF9F6', ink: '#5C5952' },
};

const merge = extendTailwindMerge({
  extend: { theme: { text: ['caption', 'copy', 'meta', 'title', 'heading', 'headline'], radius: ['card', 'control', 'pill'] } },
});

export const cx = (...parts: Array<string | false | null | undefined>): string => merge(...parts);
