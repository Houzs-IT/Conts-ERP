import { type Env, all, one, run, fail, mytToday } from './db';
import { hasColumn } from './auth';
import { isPeriod } from './payroll';
import {
  cleanerKpi, isStarRating, STAR_RATINGS,
  type CleanerKpiFigures, type CleanerKpiMoney, type CleanerKpiRow, type CleanerUnitKpi, type KpiCredit,
  type KpiReview, type MatchProblem, type StarRating,
} from '../../src/lib/cleanerKpi';

const NO_UNIT_LABEL = 'No unit';
const MATCH_PROBLEMS: readonly MatchProblem[] = ['no_booking', 'several_bookings', 'no_clean', 'no_cleaner'];

export const kpiReady = (env: Env): Promise<boolean> => hasColumn(env, 'cleaner_kpi_reviews', 'id');

export const kpiNotReady = (): Response => fail('NOT_READY', 'Cleaner KPI is not set up on this system yet.', 503);

export const hasMonthEnded = (month: string): boolean => month < mytToday().slice(0, 7);

export async function lockKpiMonth(tx: Env, month: string): Promise<{ approvedAt: string | null }> {
  await run(tx, `INSERT INTO cleaner_kpi_months (month)
    SELECT ? WHERE NOT EXISTS (SELECT 1 FROM cleaner_kpi_months WHERE month = ?) ON CONFLICT DO NOTHING`, month, month);
  const locked = await one<{ approved_at: string | null }>(tx, 'SELECT approved_at FROM cleaner_kpi_months WHERE month = ? FOR UPDATE', month);
  return { approvedAt: locked?.approved_at ?? null };
}

export async function replaceCredits(tx: Env, reviewId: string, cleanerIds: readonly string[]): Promise<void> {
  await run(tx, 'DELETE FROM cleaner_kpi_credits WHERE review_id = ?', reviewId);
  if (!cleanerIds.length) return;
  await run(tx,
    'INSERT INTO cleaner_kpi_credits (review_id, cleaner_id) SELECT ?, value FROM jsonb_array_elements_text(?::text::jsonb) ON CONFLICT DO NOTHING',
    reviewId, JSON.stringify(cleanerIds));
}

export interface KpiMonthState {
  uploadedAt: string | null;
  approval: { approvedAt: string; approvedBy: string } | null;
  snapshot: CleanerKpiRow[] | null;
}

export async function readKpiMonth(env: Env, month: string): Promise<KpiMonthState> {
  const stored = await one<{ uploaded_at: string | null; approved_at: string | null; approved_name: string | null; results: unknown }>(env,
    `SELECT m.uploaded_at, m.approved_at, u.full_name AS approved_name, m.results
       FROM cleaner_kpi_months m LEFT JOIN users u ON u.id = m.approved_by WHERE m.month = ?`, month);
  if (!stored?.approved_at) return { uploadedAt: stored?.uploaded_at ?? null, approval: null, snapshot: null };
  return {
    uploadedAt: stored.uploaded_at,
    approval: { approvedAt: stored.approved_at, approvedBy: stored.approved_name ?? '' },
    snapshot: readSnapshot(stored.results),
  };
}

export async function monthsWithReviews(env: Env): Promise<string[]> {
  const stored = await all<{ month: string }>(env, 'SELECT DISTINCT month FROM cleaner_kpi_reviews ORDER BY month DESC');
  return stored.map(entry => entry.month).filter(isPeriod);
}

interface ReviewRecord {
  id: string; confirmation_code: string; unit_number: string | null; building_name: string | null; listing_name: string;
  check_in: string; check_out: string; published_on: string; overall: number; cleanliness: number;
  comment: string; cleanliness_comment: string; private_note: string; cleaned_on: string | null;
  cleaner_list: string | null; assigned_by: string | null; problem: string | null; left_out_reason: string | null;
}

export async function readMonthReviews(env: Env, month: string): Promise<KpiReview[]> {
  const records = await all<ReviewRecord>(env,
    `SELECT r.id, r.confirmation_code, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS building_name,
            r.listing_name, r.check_in, r.check_out, r.published_on, r.overall, r.cleanliness, r.comment, r.cleanliness_comment,
            r.private_note, r.cleaned_on, r.assigned_by, r.problem, r.left_out_reason,
            (SELECT json_agg(json_build_object('id', c.id, 'name', c.full_name) ORDER BY c.full_name)::text
               FROM cleaner_kpi_credits k JOIN cleaners c ON c.id = k.cleaner_id WHERE k.review_id = r.id) AS cleaner_list
       FROM cleaner_kpi_reviews r LEFT JOIN units u ON u.id = r.unit_id LEFT JOIN properties p ON p.id = u.property_id
      WHERE r.month = ? ORDER BY r.published_on DESC, r.confirmation_code`, month);
  return records.map(toKpiReview);
}

function toKpiReview(record: ReviewRecord): KpiReview {
  return {
    id: record.id, confirmationCode: record.confirmation_code, unitNumber: record.unit_number, buildingName: record.building_name,
    listingName: record.listing_name, checkIn: record.check_in, checkOut: record.check_out, publishedOn: record.published_on,
    overall: toStarRating(record.overall), cleanliness: toStarRating(record.cleanliness), comment: record.comment,
    cleanlinessComment: record.cleanliness_comment, privateNote: record.private_note, cleanedOn: record.cleaned_on,
    cleaners: readCleanerList(record.cleaner_list), isAssignedByOffice: record.assigned_by !== null,
    problem: MATCH_PROBLEMS.find(problem => problem === record.problem) ?? null, leftOutReason: record.left_out_reason,
  };
}

function toStarRating(stored: number): StarRating {
  if (!isStarRating(stored)) throw new Error(`Cleaner KPI review has a star rating of ${stored}.`);
  return stored;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isCleanerRef = (value: unknown): value is { id: string; name: string } =>
  isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string';

function readCleanerList(stored: string | null): { id: string; name: string }[] {
  const parsed: unknown = JSON.parse(stored ?? '[]');
  return Array.isArray(parsed) ? parsed.filter(isCleanerRef) : [];
}

interface CleanerTally { name: string; credits: KpiCredit[]; units: Map<string, { unitNumber: string; buildingName: string | null; ratings: StarRating[] }> }

export function cleanerRows(reviews: readonly KpiReview[]): CleanerKpiRow[] {
  const tallies = new Map<string, CleanerTally>();
  for (const review of reviews) {
    if (review.leftOutReason !== null) continue;
    const unitNumber = review.unitNumber ?? NO_UNIT_LABEL;
    const unitKey = JSON.stringify([review.buildingName, unitNumber]);
    for (const cleaner of review.cleaners) {
      const tally: CleanerTally = tallies.get(cleaner.id) ?? { name: cleaner.name, credits: [], units: new Map() };
      tally.credits.push({ rating: review.cleanliness, sharedBy: review.cleaners.length });
      const unit = tally.units.get(unitKey) ?? { unitNumber, buildingName: review.buildingName, ratings: [] };
      unit.ratings.push(review.cleanliness);
      tally.units.set(unitKey, unit);
      tallies.set(cleaner.id, tally);
    }
  }
  return [...tallies].map(([cleanerId, tally]) => toCleanerRow(cleanerId, tally)).sort(byAverageThenName);
}

function toCleanerRow(cleanerId: string, tally: CleanerTally): CleanerKpiRow {
  const { rewardSen, netSen, bonusSen, payoutSen, ...figures } = cleanerKpi(tally.credits);
  const units = [...tally.units.values()].map(toUnitKpi).sort((first, second) => first.unitNumber.localeCompare(second.unitNumber));
  return { cleanerId, name: tally.name, figures, money: { rewardSen, netSen, bonusSen, payoutSen }, units };
}

function toUnitKpi(unit: { unitNumber: string; buildingName: string | null; ratings: StarRating[] }): CleanerUnitKpi {
  const { stars, reviews, average } = cleanerKpi(unit.ratings.map(rating => ({ rating, sharedBy: 1 })));
  return { unitNumber: unit.unitNumber, buildingName: unit.buildingName, reviews, stars, average: average ?? 0 };
}

const byAverageThenName = (first: CleanerKpiRow, second: CleanerKpiRow): number =>
  (first.figures.average ?? 0) - (second.figures.average ?? 0) || first.name.localeCompare(second.name);

const isStarTotals = (value: unknown): value is Record<StarRating, number> =>
  isRecord(value) && STAR_RATINGS.every(rating => typeof value[rating] === 'number');

const isFigures = (value: unknown): value is CleanerKpiFigures =>
  isRecord(value) && typeof value.reviews === 'number' && isStarTotals(value.stars) && typeof value.isEligible === 'boolean'
  && (value.average === null || typeof value.average === 'number');

const isMoney = (value: unknown): value is CleanerKpiMoney =>
  isRecord(value) && isStarTotals(value.rewardSen)
  && [value.netSen, value.bonusSen, value.payoutSen].every(amountSen => typeof amountSen === 'number');

const isUnitKpi = (value: unknown): value is CleanerUnitKpi =>
  isRecord(value) && typeof value.unitNumber === 'string' && (value.buildingName === null || typeof value.buildingName === 'string')
  && typeof value.reviews === 'number' && typeof value.average === 'number' && isStarTotals(value.stars);

const isCleanerRow = (value: unknown): value is CleanerKpiRow =>
  isRecord(value) && typeof value.cleanerId === 'string' && typeof value.name === 'string' && isFigures(value.figures)
  && isMoney(value.money) && Array.isArray(value.units) && value.units.every(isUnitKpi);

function readSnapshot(stored: unknown): CleanerKpiRow[] {
  const parsed: unknown = typeof stored === 'string' ? JSON.parse(stored) : stored;
  if (!Array.isArray(parsed) || !parsed.every(isCleanerRow)) throw new Error('The approved Cleaner KPI results cannot be read.');
  return parsed;
}
