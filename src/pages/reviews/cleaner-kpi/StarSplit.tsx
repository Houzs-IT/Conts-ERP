import { cx, TONE } from '../../../lib/design-tokens';
import { STAR_RATINGS, type CleanerKpiFigures } from '../../../lib/cleanerKpi';

export const starSplitText = (stars: CleanerKpiFigures['stars']): string =>
  STAR_RATINGS.filter(rating => stars[rating] > 0).map(rating => `${rating} star: ${stars[rating]}`).join(', ');

export function StarSplit({ stars }: { stars: CleanerKpiFigures['stars'] }) {
  const parts = [
    { key: 'five', reviews: stars[5], fill: TONE.success.dot },
    { key: 'four', reviews: stars[4], fill: TONE.warning.dot },
    { key: 'low', reviews: stars[3] + stars[2] + stars[1], fill: TONE.critical.dot },
  ].filter(part => part.reviews > 0);
  return (
    <span role="img" aria-label={starSplitText(stars)} title={starSplitText(stars)} className="flex gap-0.5 w-full min-w-40 h-2 rounded-pill overflow-hidden">
      {parts.map(part => <span key={part.key} className={cx('min-w-1 basis-0', part.fill)} style={{ flexGrow: part.reviews }} />)}
    </span>
  );
}
