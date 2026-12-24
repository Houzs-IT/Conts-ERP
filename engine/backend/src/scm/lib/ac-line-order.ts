type Orderable<T> = { order(col: string, opts: { ascending: boolean }): T };

export function inAcLineOrder<T extends Orderable<T>>(q: T): T {
  return q.order('created_at', { ascending: true }).order('id', { ascending: true });
}
