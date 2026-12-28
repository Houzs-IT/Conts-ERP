/** A value just picked for one row. It holds only while that very row object is on screen: the next answer from the
 *  server brings new row objects, so what the server says always wins. */
export interface JustGiven<R, V> { row: R; value: V }
export const shownFor = <R, V>(given: JustGiven<R, V> | null, row: R, saved: V): V => (given && given.row === row ? given.value : saved);
