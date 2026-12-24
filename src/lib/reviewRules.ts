export const REVIEW_WINDOW_DAYS: Readonly<Record<string, number>> = { airbnb: 14, booking_com: 14 };

export const reviewWindowDays = (channel: string | null | undefined): number | null =>
  (channel && REVIEW_WINDOW_DAYS[channel]) || null;

export const daysSince = (checkOut: string, today: string): number =>
  Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${checkOut.slice(0, 10)}T00:00:00Z`)) / 864e5);

export const windowClosed = (channel: string | null | undefined, checkOut: string, today: string): boolean => {
  const days = reviewWindowDays(channel);
  return days !== null && daysSince(checkOut, today) > days;
};

export const BAD_REVIEW_MAX = 3;
export const isBadReview = (rating: number): boolean => rating <= BAD_REVIEW_MAX;

export type Scale = { value: number; max: 5 | 10 };
export const nativeOverall = (channel: string | null | undefined, rating: number): Scale =>
  channel === 'booking_com' ? { value: Math.round(rating * 20) / 10, max: 10 } : { value: Math.round(rating * 100) / 100, max: 5 };
export const nativeCategory = (channel: string | null | undefined, score10: number): Scale =>
  channel === 'booking_com' ? { value: score10, max: 10 } : { value: Math.round(score10 * 5) / 10, max: 5 };
export const scaleText = (s: Scale): string => `${Number.isInteger(s.value) ? s.value : s.value.toFixed(1)} / ${s.max}`;

const CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  clean: 'cleanliness', cleanliness: 'cleanliness', 'value for money': 'value', value_for_money: 'value', value: 'value',
  checkin: 'checkin', 'check in': 'checkin', 'check-in': 'checkin', check_in: 'checkin',
  accuracy: 'accuracy', communication: 'communication', location: 'location', facilities: 'facilities',
  staff: 'staff', comfort: 'comfort', services: 'services',
};
export const categoryKey = (raw: string): string => {
  const k = String(raw ?? '').trim().toLowerCase();
  return CATEGORY_ALIASES[k] ?? CATEGORY_ALIASES[k.replace(/_/g, ' ')] ?? k.replace(/\s+/g, '_');
};
export const categoryKeySql = (expr: string): string =>
  `(CASE lower(trim(${expr})) ${Object.entries(CATEGORY_ALIASES).map(([a, k]) => `WHEN '${a}' THEN '${k}'`).join(' ')} ELSE replace(lower(trim(${expr})), ' ', '_') END)`;

export const AIRBNB_CATEGORIES = ['cleanliness', 'accuracy', 'communication', 'checkin', 'location', 'value'] as const;
const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  cleanliness: 'Cleanliness', accuracy: 'Accuracy', communication: 'Communication', checkin: 'Check-in', location: 'Location',
  value: 'Value', facilities: 'Facilities', staff: 'Staff', comfort: 'Comfort', services: 'Services',
};
export const categoryLabel = (key: string): string => CATEGORY_LABELS[key] ?? (key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' '));

export const CATEGORY_FLAG_BELOW: Readonly<Record<string, number>> = { cleanliness: 4.7 };
export const categoryFlagged = (key: string, avg5: number | null | undefined): boolean =>
  avg5 != null && CATEGORY_FLAG_BELOW[key] != null && avg5 < CATEGORY_FLAG_BELOW[key];
export const LOW_CLEANLINESS_BELOW = 4.7;

export function tagInfo(code: string): { code: string; label: string; tone: 'positive' | 'negative' | 'other' } {
  const c = String(code ?? '');
  const m = /^(?:guest_review_host|host_review_guest)_(positive|negative)_(.+)$/.exec(c);
  const rest = (m ? m[2] : c).replace(/_/g, ' ').trim();
  return { code: c, label: rest.charAt(0).toUpperCase() + rest.slice(1), tone: m ? (m[1] as 'positive' | 'negative') : 'other' };
}

export const GUEST_REVIEW_WINDOW_DAYS = 14;
export const BAD_GUEST_SEND_DAY = 13;
export const GUEST_REVIEW_CATEGORIES = ['cleanliness', 'communication', 'respect_house_rules'] as const;
export type GuestReviewCategory = typeof GUEST_REVIEW_CATEGORIES[number];
export const GUEST_CATEGORY_LABELS: Readonly<Record<GuestReviewCategory, string>> = {
  cleanliness: 'Cleanliness', communication: 'Communication', respect_house_rules: 'Respect for house rules',
};
export const GUEST_REVIEW_TAGS: Readonly<Record<GuestReviewCategory, { positive: string[]; negative: string[] }>> = {
  cleanliness: {
    positive: ['host_review_guest_positive_neat_and_tidy', 'host_review_guest_positive_kept_in_good_condition', 'host_review_guest_positive_took_care_of_garbage'],
    negative: ['host_review_guest_negative_ignored_checkout_directions', 'host_review_guest_negative_garbage', 'host_review_guest_negative_messy_kitchen', 'host_review_guest_negative_damage', 'host_review_guest_negative_ruined_bed_linens'],
  },
  respect_house_rules: {
    positive: [],
    negative: ['host_review_guest_negative_arrived_early', 'host_review_guest_negative_stayed_past_checkout', 'host_review_guest_negative_unapproved_guests', 'host_review_guest_negative_unapproved_pet', 'host_review_guest_negative_did_not_respect_quiet_hours', 'host_review_guest_negative_unapproved_filming', 'host_review_guest_negative_unapproved_event', 'host_review_guest_negative_smoking'],
  },
  communication: {
    positive: ['host_review_guest_positive_helpful_messages', 'host_review_guest_positive_respectful', 'host_review_guest_positive_always_responded'],
    negative: ['host_review_guest_negative_unhelpful_messages', 'host_review_guest_negative_disrespectful', 'host_review_guest_negative_unreachable', 'host_review_guest_negative_slow_responses'],
  },
};
export const ALL_GUEST_REVIEW_TAGS: readonly string[] = Object.values(GUEST_REVIEW_TAGS).flatMap(t => [...t.positive, ...t.negative]);

const DAY_MS = 864e5;
const at = (checkOut: string, checkOutTime: string | null | undefined, days: number): string =>
  new Date(Date.parse(`${checkOut.slice(0, 10)}T${checkOutTime && /^\d{2}:\d{2}$/.test(checkOutTime) ? checkOutTime : '11:00'}:00+08:00`) + days * DAY_MS).toISOString();
export const guestReviewDeadline = (checkOut: string, checkOutTime?: string | null): string => at(checkOut, checkOutTime, GUEST_REVIEW_WINDOW_DAYS);
export const badGuestSendAt = (checkOut: string, checkOutTime?: string | null): string => at(checkOut, checkOutTime, BAD_GUEST_SEND_DAY);
export function timeLeft(deadline: string, now = Date.now()): { ms: number; text: string; closed: boolean } {
  const ms = Date.parse(deadline) - now;
  if (!(ms > 0)) return { ms: 0, text: 'Window closed', closed: true };
  const h = Math.floor(ms / 36e5), d = Math.floor(h / 24), rh = h % 24;
  const text = d > 0 ? `${d} ${d === 1 ? 'day' : 'days'}${rh ? ` ${rh} h` : ''} left` : h > 0 ? `${h} h left` : `${Math.max(1, Math.floor(ms / 6e4))} min left`;
  return { ms, text, closed: false };
}

export const fillTemplate = (body: string, v: { guest?: string | null; unit?: string | null }): string =>
  body.replace(/\{guest\}/gi, (v.guest ?? '').trim().split(/\s+/)[0] || 'our guest').replace(/\{unit\}/gi, (v.unit ?? '').trim() || 'the unit');
