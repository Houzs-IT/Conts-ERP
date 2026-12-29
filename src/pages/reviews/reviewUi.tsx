import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import Icon from '../../components/Icon';
import { Card } from '../../components/Card';
import { StatTile } from '../../components/Metric';
import { StatusBadge } from '../../components/StatusBadge';
import { cx } from '../../lib/design-tokens';
import type { Tone } from '../../lib/types';
import { categoryLabel, categoryFlagged, scaleText, type Scale } from '../../lib/reviewRules';

/* Pieces of the Reviews screens laid out the way Airbnb's host Reviews page is (owner, 3 Nov 2026): a big overall
 * score with a star, a row per category with its icon, score and a thin bar, the 5-to-1 spread, review cards with the
 * guest's initials, the stay, the stars and a "Show more", the host's response under the review. Our tokens and
 * fonts, no Airbnb marks. Booking.com keeps its own look: a score out of 10, and Liked / Disliked. */

/** Icons already in the app's icon set (adding new ones grows the first download). */
export const CATEGORY_ICON: Readonly<Record<string, string>> = {
  cleanliness: 'Sparkles', accuracy: 'CircleCheck', checkin: 'KeyRound', communication: 'MessageSquare', location: 'MapPin', value: 'Tag',
  staff: 'Users', facilities: 'Building2', comfort: 'Sofa', services: 'BadgeCheck',
};

export const CARD_INSET = 'p-4 sm:p-5';
export const ROW_INSET = 'px-4 sm:px-5';
export const TILE_GRID = 'grid grid-cols-2 gap-3 sm:gap-4';
export const ROW_FOCUS = 'focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-gold-ink';
export const ROW_DIVIDER = '[&+&]:[border-top:1px_solid_var(--color-line-soft)]';

export function ReviewSurface({ children, className }: { children: ReactNode; className?: string }) {
  return <Card className={className} style={{ borderColor: 'var(--color-line)' }}>{children}</Card>;
}

export function ReviewTile({ label, value, hint, tone, onClick }: { label: string; value: string | undefined; hint?: ReactNode; tone?: Tone; onClick?: () => void }) {
  return (
    <div className="relative min-w-0 grid">
      <StatTile label={label} value={value} hint={hint} tone={tone} onClick={onClick} className={cx('review-tile', onClick && ROW_FOCUS)} />
      {onClick && <span aria-hidden className="absolute right-3 top-3 inline-flex text-muted-ink pointer-events-none"><Icon name="ChevronRight" size="sm" /></span>}
    </div>
  );
}

export function TextLink({ to, children, className, onClick }: { to: string; children: ReactNode; className?: string; onClick?: (event: MouseEvent) => void }) {
  return <Link to={to} onClick={onClick} className={cx('review-link hit-target', className)}>{children}</Link>;
}

/** One filled star, sized by the surrounding text (1em). */
export function StarMark({ className }: { className?: string }) {
  return <Star aria-hidden size="1em" fill="currentColor" strokeWidth={0} className={cx('inline-block flex-none', className)} />;
}

export function Stars({ n, max = 5, size = 'sm', label }: { n: number; max?: 5; size?: 'xs' | 'sm' | 'base'; label?: string }) {
  const whole = Math.round(n);
  return (
    <span className={cx('inline-flex gap-px leading-none', size === 'xs' ? 'text-caption' : size === 'sm' ? 'text-copy' : 'text-title')} role="img" aria-label={label ?? `${n} out of ${max} stars`}>
      {Array.from({ length: max }, (_, i) => <StarMark key={i} className={i < whole ? 'text-ink' : 'text-line'} />)}
    </span>
  );
}

export function NativeScore({ s, size = 'sm' }: { s: Scale; size?: 'sm' | 'base' }) {
  return s.max === 10
    ? <span className="text-copy font-semibold tabular-nums whitespace-nowrap">{scaleText(s)}</span>
    : <span className="inline-flex items-center gap-1.5"><Stars n={s.value} size={size} /><span className="text-meta tabular-nums text-muted-ink">{scaleText(s)}</span></span>;
}

const AVATAR_TINTS = ['bg-gold-tint text-gold-ink', 'bg-info-bg text-info', 'bg-success-bg text-success', 'bg-accent-bg text-accent', 'bg-neutral-bg text-neutral'];
export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? 'G') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  const tint = AVATAR_TINTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_TINTS.length];
  return (
    <span aria-hidden className={cx('inline-grid place-items-center rounded-full font-semibold shrink-0', tint)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}>{initials}</span>
  );
}

/** One category the Airbnb way: icon, name, a thin bar and the score. `score` and `max` are on the scale shown. */
export function CategoryRow({ k, score, max, reviews, flagKey }: { k: string; score: number | null; max: 5 | 10; reviews?: number; flagKey?: boolean }) {
  const flagged = !!flagKey && max === 5 && categoryFlagged(k, score);
  return (
    <div className="flex items-center gap-3 min-w-0 py-1.5" title={reviews != null ? `${reviews} ${reviews === 1 ? 'score' : 'scores'}` : undefined}>
      <span className={cx('shrink-0', flagged ? 'text-critical' : 'text-ink-2')}><Icon name={CATEGORY_ICON[k] ?? 'Star'} size="sm" /></span>
      {/* The bar gives way before the name does: at a half-width pane the names were cut to one letter (walk W7-12). */}
      <span className={cx('text-copy min-w-0 truncate', flagged && 'text-critical font-medium')}>{categoryLabel(k)}</span>
      <span className="flex-1 min-w-[24px] max-w-[96px] ml-auto h-[4px] rounded-full bg-line overflow-hidden">
        <span className={cx('block h-full rounded-full', flagged ? 'bg-critical' : 'bg-ink')} style={{ width: `${score == null ? 0 : Math.max(0, Math.min(1, score / max)) * 100}%` }} />
      </span>
      <span className={cx('w-9 text-right text-copy font-semibold tabular-nums shrink-0', flagged && 'text-critical')}>{score == null ? '-' : score.toFixed(1)}</span>
    </div>
  );
}

/** Six categories in two columns where the box is wide enough for every name, one otherwise, Airbnb's order. The box,
 *  not the screen, decides: beside the overall spread at a half-width pane, two columns cut "Communication" short. */
export function CategoryGrid({ keys, scores, max, flag }: { keys: readonly string[]; scores: Record<string, { average: number; reviews: number } | undefined>; max: 5 | 10; flag?: boolean }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 @min-[28rem]:grid-cols-2 gap-x-8">
        {keys.map(k => <CategoryRow key={k} k={k} score={scores[k]?.average ?? null} reviews={scores[k]?.reviews} max={max} flagKey={flag} />)}
      </div>
    </div>
  );
}

/** Airbnb's "Overall rating" spread: a thin bar per star, 5 down to 1. */
export function Distribution({ stars, total, onPick }: { stars: Record<string, number>; total: number; onPick?: (n: number) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      {[5, 4, 3, 2, 1].map(n => {
        const k = stars[n] ?? 0;
        const pct = total ? (k / total) * 100 : 0;
        const Tag = onPick ? 'button' : 'div';
        return (
          <Tag key={n} type={onPick ? 'button' : undefined} onClick={onPick ? () => onPick(n) : undefined}
            aria-label={onPick ? `${n} stars: ${k} reviews. Show them.` : undefined}
            className={cx('flex items-center gap-2.5 bg-transparent border-none p-0 text-left [font-family:inherit] text-ink-2', onPick && cx('cursor-pointer rounded-control hover:bg-gold-tint max-md:min-h-11', ROW_FOCUS))}>
            <span className="w-3 text-meta tabular-nums">{n}</span>
            <span className="flex-1 h-[4px] rounded-full bg-line overflow-hidden"><span className="block h-full rounded-full bg-ink" style={{ width: `${pct}%` }} /></span>
            <span className="w-8 text-right text-caption tabular-nums text-muted-ink">{k}</span>
            {onPick && <span aria-hidden className="inline-flex text-muted-ink"><Icon name="ChevronRight" size="sm" /></span>}
          </Tag>
        );
      })}
    </div>
  );
}

export function TagChips({ tags, counts }: { tags: { code: string; label: string; tone: string; count?: number }[]; counts?: boolean }) {
  if (!tags.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {tags.map(t => (
        <StatusBadge key={t.code} tone={t.tone === 'negative' ? 'danger' : t.tone === 'positive' ? 'success' : 'neutral'}
          label={<>{t.label}{counts && t.count != null && <span className="ml-1.5 font-semibold tabular-nums">{t.count}</span>}</>} />
      ))}
    </div>
  );
}

/** Long text cut to a few lines with "Show more", as Airbnb's cards do. */
export const NO_WRITTEN_REVIEW = 'No written review, score only.';

export function Clamp({ text, lines = 6 }: { text: string; lines?: number }) {
  const [open, setOpen] = useState(false);
  const [isTooLong, setIsTooLong] = useState(false);
  const paragraphRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const paragraph = paragraphRef.current;
    if (!paragraph) return;
    const measureOverflow = (): void => {
      const isRowClosed = paragraph.clientHeight === 0;
      if (isRowClosed) return;
      const lineHeightPx = parseFloat(getComputedStyle(paragraph).lineHeight);
      setIsTooLong(paragraph.scrollHeight > lines * lineHeightPx + 1);
    };
    measureOverflow();
    const resizeObserver = new ResizeObserver(measureOverflow);
    resizeObserver.observe(paragraph);
    return () => resizeObserver.disconnect();
  }, [text, lines]);
  return (
    <div className="flex flex-col gap-1 items-start">
      <p ref={paragraphRef} className="m-0 max-w-[75ch] text-copy leading-[1.6] [text-wrap:pretty] whitespace-pre-line [overflow-wrap:anywhere]"
        style={!open ? { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : undefined}>{text}</p>
      {isTooLong && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
          className="relative before:content-[''] before:absolute before:-inset-x-2 before:-inset-y-3 bg-transparent border-none p-0 cursor-pointer [font-family:inherit] text-copy font-semibold text-ink underline underline-offset-2">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/** A soft notice box (Airbnb's private feedback and "hidden until you review" panels). */
export function Notice({ icon, title, children, tone = 'muted', action }: { icon: string; title: string; children?: ReactNode; tone?: 'muted' | 'warning' | 'critical' | 'info'; action?: ReactNode }) {
  const toneCls = tone === 'warning' ? 'bg-warning-bg border-warning-line' : tone === 'critical' ? 'bg-critical-bg border-critical-line' : tone === 'info' ? 'bg-info-bg border-info-line' : 'bg-muted border-line';
  return (
    <div className={cx('flex items-start gap-3 rounded-card border border-solid px-4 py-3', toneCls)}>
      <span className="mt-0.5 text-ink-2"><Icon name={icon} size="sm" /></span>
      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
        <span className="text-copy font-semibold">{title}</span>
        {children && <div className="text-meta text-muted-ink [overflow-wrap:anywhere]">{children}</div>}
      </div>
      {action}
    </div>
  );
}

/** Booking.com sends its review as "Liked: ..." and "Disliked: ..." lines (functions/_lib/channexMessageSync.ts). */
export function splitBooking(comment: string | null): { headline: string | null; liked: string | null; disliked: string | null } {
  if (!comment) return { headline: null, liked: null, disliked: null };
  const lines = comment.split('\n');
  const liked = lines.filter(l => l.startsWith('Liked:')).map(l => l.slice(6).trim()).join(' ') || null;
  const disliked = lines.filter(l => l.startsWith('Disliked:')).map(l => l.slice(9).trim()).join(' ') || null;
  const rest = lines.filter(l => !l.startsWith('Liked:') && !l.startsWith('Disliked:')).join('\n').trim() || null;
  return { headline: rest, liked, disliked };
}

/** "Stayed Oct 2026 · 3 nights", from the stay dates. */
export function stayLine(checkIn: string | null, checkOut: string | null): string | null {
  if (!checkIn || !checkOut) return null;
  const n = Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 864e5);
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(checkIn.slice(5, 7)) - 1];
  return `Stayed ${m} ${checkIn.slice(0, 4)} · ${n} ${n === 1 ? 'night' : 'nights'}`;
}
