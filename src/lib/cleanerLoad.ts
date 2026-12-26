/** The load beside a cleaner in an assign picker (components/CleanerPicks.tsx): the jobs open on the day picked, then
 *  the jobs still open from earlier days, so a cleaner holding overdue jobs never reads as free (walk W7-27). */
export function cleanerLoad(busy: number, overdue: number | undefined, when: string): string {
  return `${busy} open ${when}${overdue ? ` · ${overdue} overdue` : ''}`;
}
