import { GUEST_REVIEW_WINDOW_DAYS } from '../../src/lib/reviewRules';

/** A finished guest stay that could have left a review, for reservation row `r`: not cancelled, not a no-show or an
 *  unanswered inquiry, and not an owner stay or a maintenance block. Callers add the checkout cut-off. */
export const STAY_SQL = `r.state NOT IN ('cancelled','no_show','inquiry','pending') AND r.channel NOT IN ('maintenance_block','owner_stay')`;

const CHECK_OUT_TIME_SQL = `CASE WHEN r.check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN r.check_out_time ELSE '11:00' END`;
export const GUEST_REVIEW_WINDOW_OPEN_SQL = `(left(r.check_out, 10) || ' ' || ${CHECK_OUT_TIME_SQL}) > to_char((now() AT TIME ZONE 'Asia/Kuala_Lumpur') - interval '${GUEST_REVIEW_WINDOW_DAYS * 24} hours', 'YYYY-MM-DD HH24:MI')`;
