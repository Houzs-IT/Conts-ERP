/** A read as the Dashboard sees it (lib/useApi.ts Query): its answer, whether it is on its way, and why it failed. */
export interface Read { data: unknown; loading: boolean; error: string | null }

/** True once every one of the Dashboard's first reads has answered or failed. The page paints its groups together then,
 *  instead of six groups of cards popping in one by one as each answer lands (walk W7-8). A read that already has an
 *  answer (this tab a moment ago, or the saved one from an earlier visit) counts as answered. */
export function firstPaintReady(reads: readonly Read[]): boolean {
  return reads.every(r => r.data !== null || r.error !== null || !r.loading);
}

/** The longest the Dashboard holds its groups back for that one paint. Past it, the groups that have answered paint and a
 *  read still out keeps its own skeleton, so one slow read never holds the whole page. */
export const FIRST_PAINT_WAIT_MS = 1500;

/** What "Where reservations come from" shows (walk W7-7): nothing is said before the first answer, a failed read says
 *  so, a person the server does not give channel money says that, and an empty month says it has no reservations. */
export type ChannelCard = 'waiting' | 'failed' | 'restricted' | 'empty' | 'rows';

export function channelCard(o: { ready: boolean; read: Read; restricted: boolean; rows: number }): ChannelCard {
  if (o.rows > 0) return 'rows';
  if (!o.ready || (o.read.loading && o.read.data === null)) return 'waiting';
  if (o.read.error !== null && o.read.data === null) return 'failed';
  if (o.restricted) return 'restricted';
  return 'empty';
}

/** The banner over the Dashboard when a read failed: it claims earlier figures only when there are some on screen. */
export function failureBanner(failed: readonly Read[]): string | null {
  const first = failed.find(r => r.error !== null);
  if (!first) return null;
  const blank = failed.some(r => r.error !== null && r.data === null);
  return `${blank ? 'Some figures could not load.' : 'Showing the last figures we have.'} ${first.error}`;
}
