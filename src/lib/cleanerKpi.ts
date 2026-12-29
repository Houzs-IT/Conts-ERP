export const STAR_RATINGS = [5, 4, 3, 2, 1] as const;
export type StarRating = (typeof STAR_RATINGS)[number];

export const REWARD_SEN: Readonly<Record<StarRating, number>> = { 5: 500, 4: -100, 3: -200, 2: -300, 1: -400 };
export const BONUS_SEN = 5000;
export const BONUS_ABOVE_AVERAGE = 4.8;
export const PAYABLE_FROM_AVERAGE = 4;
export const DETAIL_MAX_RATING = 4;
export const NO_UNIT_LABEL = 'No unit';

export interface KpiCredit { rating: StarRating; sharedBy: number }

export interface CleanerKpi {
  reviews: number;
  stars: Record<StarRating, number>;
  rewardSen: Record<StarRating, number>;
  average: number | null;
  isEligible: boolean;
  netSen: number;
  bonusSen: number;
  payoutSen: number;
}

export const isStarRating = (value: unknown): value is StarRating => STAR_RATINGS.some(rating => rating === value);

const zeroPerStar = (): Record<StarRating, number> => ({ 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 });

export function cleanerKpi(credits: readonly KpiCredit[]): CleanerKpi {
  const stars = zeroPerStar(), rewardSen = zeroPerStar();
  let starSum = 0;
  for (const { rating, sharedBy } of credits) {
    stars[rating] += 1;
    rewardSen[rating] += REWARD_SEN[rating] / sharedBy;
    starSum += rating;
  }
  const reviews = credits.length;
  for (const rating of STAR_RATINGS) rewardSen[rating] = Math.round(rewardSen[rating]);
  const netSen = STAR_RATINGS.reduce((total, rating) => total + rewardSen[rating], 0);
  const isEligible = reviews > 0 && starSum >= PAYABLE_FROM_AVERAGE * reviews;
  const bonusSen = reviews > 0 && starSum * 10 > BONUS_ABOVE_AVERAGE * 10 * reviews ? BONUS_SEN : 0;
  return { reviews, stars, rewardSen, average: reviews ? starSum / reviews : null, isEligible, netSen, bonusSen, payoutSen: isEligible ? Math.max(0, netSen + bonusSen) : 0 };
}

export function averageText(average: number | null): string {
  if (average === null) return '-';
  const rounded = average.toFixed(2);
  const looksLikeLimit = [BONUS_ABOVE_AVERAGE, PAYABLE_FROM_AVERAGE].some(limit => Number(rounded) === limit && average !== limit);
  return looksLikeLimit ? average.toFixed(4) : rounded;
}

export const RATED_CATEGORIES = ['cleanliness', 'accuracy', 'checkin', 'communication', 'location', 'value'] as const;
export interface CategoryRating { category: (typeof RATED_CATEGORIES)[number]; rating: StarRating }
export interface CategoryComment { category: string; comment: string }

export interface AirbnbReviewRow {
  confirmationCode: string;
  listingName: string;
  checkIn: string;
  checkOut: string;
  publishedOn: string;
  overall: StarRating;
  cleanliness: StarRating;
  comment: string;
  cleanlinessComment: string;
  privateNote: string;
  categoryRatings: CategoryRating[];
  categoryComments: CategoryComment[];
  tags: string[];
  hostReply: string;
}

export type MatchProblem = 'no_booking' | 'several_bookings' | 'no_clean' | 'no_cleaner';

export interface KpiReview {
  id: string;
  confirmationCode: string;
  unitNumber: string | null;
  buildingName: string | null;
  listingName: string;
  checkIn: string;
  checkOut: string;
  publishedOn: string;
  overall: StarRating;
  cleanliness: StarRating;
  comment: string;
  cleanlinessComment: string;
  privateNote: string;
  cleanedOn: string | null;
  cleaners: { id: string; name: string }[];
  isAssignedByOffice: boolean;
  problem: MatchProblem | null;
  leftOutReason: string | null;
}

export interface CleanerUnitKpi { unitNumber: string; buildingName: string | null; reviews: number; stars: Record<StarRating, number>; average: number }

export type CleanerKpiFigures = Omit<CleanerKpi, 'rewardSen' | 'netSen' | 'bonusSen' | 'payoutSen'>;
export type CleanerKpiMoney = Pick<CleanerKpi, 'rewardSen' | 'netSen' | 'bonusSen' | 'payoutSen'>;

export interface CleanerKpiRow {
  cleanerId: string;
  name: string;
  figures: CleanerKpiFigures;
  money: CleanerKpiMoney | null;
  units: CleanerUnitKpi[];
}

export interface OfficeKpiPayload {
  month: string;
  months: string[];
  canEdit: boolean;
  canApprove: boolean;
  hasMonthEnded: boolean;
  lastUploadedAt: string | null;
  approval: { approvedAt: string; approvedBy: string } | null;
  cleaners: CleanerKpiRow[];
  reviews: KpiReview[];
  cleanerOptions: { id: string; name: string }[];
}

export interface KpiImportResult { read: number; added: number; updated: number; matched: number; needsCleaner: number; skippedApproved: number; months: string[] }

export type FieldKpiReview = Pick<KpiReview, 'id' | 'unitNumber' | 'buildingName' | 'publishedOn' | 'cleanliness' | 'comment' | 'cleanlinessComment'> & { sharedBy: number };

export interface FieldKpiPayload { month: string; months: string[]; isApproved: boolean; kpi: CleanerKpi; lowReviews: FieldKpiReview[] }

const REQUIRED_COLUMNS = ['Confirmation Code', 'Review Published', 'Cleanliness Rating', 'Overall Rating', 'Check-in', 'Check-out'] as const;
const CATEGORY_COLUMNS = {
  cleanliness: 'Cleanliness Rating', accuracy: 'Accuracy Rating', checkin: 'Check-in Rating',
  communication: 'Communication Rating', location: 'Location Rating', value: 'Value Rating',
} as const satisfies Record<CategoryRating['category'], string>;
export const MAX_TAGS = 100;
export const MAX_TAG_LENGTH = 120;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CONFIRMATION_CODE = /^[A-Z0-9]{6,20}$/;
const MAX_COMMENT_LENGTH = 4000;

export type AirbnbFile = { ok: true; reviews: AirbnbReviewRow[] } | { ok: false; error: string };

const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;
const shorten = (text: string, maxLength: number): string => text.slice(0, maxLength).replace(HALF_CHARACTER_AT_END, '');

const isRealDay = (day: string): boolean => {
  if (!ISO_DAY.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
};

const readCategoryRatings = (cell: (column: string) => string): CategoryRating[] => RATED_CATEGORIES.flatMap(category => {
  const rating = Number(cell(CATEGORY_COLUMNS[category]));
  return isStarRating(rating) ? [{ category, rating }] : [];
});

const CATEGORY_LABEL = /(?:^|[;\n]\s*)([A-Z][A-Z_-]+):\s*/;
export const MAX_CATEGORY_COMMENTS = 20;
export const MAX_CATEGORY_LENGTH = 60;

export function readCategoryComments(commentText: string): CategoryComment[] {
  const [unlabelled, ...labelled] = commentText.trim().split(CATEGORY_LABEL);
  const comments: CategoryComment[] = unlabelled ? [{ category: 'other', comment: unlabelled }] : [];
  for (let position = 0; position < labelled.length; position += 2) {
    comments.push({ category: labelled[position].toLowerCase().replace('-', '').slice(0, MAX_CATEGORY_LENGTH), comment: labelled[position + 1].trim() });
  }
  return comments.filter(({ comment }) => comment).slice(0, MAX_CATEGORY_COMMENTS)
    .map(({ category, comment }) => ({ category, comment: shorten(comment, MAX_COMMENT_LENGTH) }));
}

const UTF8_TAIL = '[\\u0080-\\u00BF\\u20AC\\u201A\\u0192\\u201E\\u2026\\u2020\\u2021\\u02C6\\u2030\\u0160\\u2039\\u0152\\u017D\\u2018\\u2019\\u201C\\u201D\\u2022\\u2013\\u2014\\u02DC\\u2122\\u0161\\u203A\\u0153\\u017E\\u0178]';
const UTF8_READ_AS_WINDOWS_TEXT = new RegExp(`[\\u00C2-\\u00DF]${UTF8_TAIL}|[\\u00E0-\\u00EF]${UTF8_TAIL}{2}|[\\u00F0-\\u00F4]${UTF8_TAIL}{3}`, 'g');
const ONLY_ORDINARY_PUNCTUATION = /^.[\u2018\u2019\u201C\u201D\u2026\u2013\u2014\u2022\u00A0\u00AB\u00BB\u00B7]+$/;
const ONLY_LOST_LETTERS = /^\?{4,}$/;

export const isDamagedText = (text: string): boolean =>
  text.includes('\uFFFD')
  || ONLY_LOST_LETTERS.test(text.replace(/\s/g, ''))
  || (text.match(UTF8_READ_AS_WINDOWS_TEXT) ?? []).some(match => !ONLY_ORDINARY_PUNCTUATION.test(match));

const readTags = (tagText: string): string[] => [...new Set(tagText.split(';')
  .map(tag => tag.slice(tag.indexOf(':') + 1).trim().toLowerCase())
  .filter(tag => tag && tag.length <= MAX_TAG_LENGTH))].slice(0, MAX_TAGS);

export function readAirbnbReviews(header: readonly string[], rows: readonly Record<string, unknown>[]): AirbnbFile {
  const missing = REQUIRED_COLUMNS.filter(column => !header.includes(column));
  if (missing.length) return { ok: false, error: `This is not an Airbnb reviews file. Missing: ${missing.join(', ')}.` };
  if (!rows.length) return { ok: false, error: 'This file has no reviews in it.' };
  if (rows.some(row => Object.values(row).some(cellText => isDamagedText(String(cellText ?? ''))))) return { ok: false, error: 'Text is damaged. Upload the original Airbnb file.' };
  const reviews: AirbnbReviewRow[] = [];
  const seenCodes = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const cell = (column: string): string => String(row[column] ?? '').trim();
    const line = `Line ${index + 2}`;
    const confirmationCode = cell('Confirmation Code').toUpperCase();
    if (!CONFIRMATION_CODE.test(confirmationCode)) return { ok: false, error: `${line} has no confirmation code we can read.` };
    if (seenCodes.has(confirmationCode)) return { ok: false, error: `${line}: ${confirmationCode} is in the file twice.` };
    seenCodes.add(confirmationCode);
    const overall = Number(cell('Overall Rating')), cleanliness = Number(cell('Cleanliness Rating'));
    if (!isStarRating(overall) || !isStarRating(cleanliness)) return { ok: false, error: `${line} (${confirmationCode}) needs an overall and a cleanliness rating from 1 to 5.` };
    const publishedOn = cell('Review Published'), checkIn = cell('Check-in'), checkOut = cell('Check-out'); // vocab-ok: Airbnb's own column name
    if (![publishedOn, checkIn, checkOut].every(isRealDay)) return { ok: false, error: `${line} (${confirmationCode}) has a date we cannot read. Dates look like 2026-12-01.` };
    const categoryComments = readCategoryComments(cell('Category Comments'));
    reviews.push({
      confirmationCode, overall, cleanliness, publishedOn, checkIn, checkOut,
      listingName: shorten(cell('Listing Name'), 200),
      comment: shorten(cell('Public Review'), MAX_COMMENT_LENGTH),
      cleanlinessComment: shorten(categoryComments.filter(({ category }) => category === 'cleanliness').map(({ comment }) => comment).join(' '), MAX_COMMENT_LENGTH),
      privateNote: shorten(cell('Note to Host'), MAX_COMMENT_LENGTH),
      categoryRatings: readCategoryRatings(cell),
      categoryComments,
      tags: readTags(cell('Tags')),
      hostReply: shorten(cell('Host Response'), MAX_COMMENT_LENGTH),
    });
  }
  return { ok: true, reviews };
}
