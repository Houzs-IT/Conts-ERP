export interface LayoutColumn { key: string; hidden: boolean }

export function moveColumn<T extends LayoutColumn>(layout: T[], from: string, to: string, side: 'before' | 'after'): T[] {
  const i = layout.findIndex(c => c.key === from), j = layout.findIndex(c => c.key === to);
  if (i < 0 || j < 0 || i === j) return layout;
  const rest = layout.filter((_, k) => k !== i);
  const at = rest.findIndex(c => c.key === to) + (side === 'after' ? 1 : 0);
  const next = [...rest.slice(0, at), layout[i], ...rest.slice(at)];
  return next.every((c, k) => c === layout[k]) ? layout : next;
}

export const dropSide = (x: number, box: { left: number; width: number }): 'before' | 'after' =>
  (x < box.left + box.width / 2 ? 'before' : 'after');

export const COLUMN_DRAG_TYPE = 'application/x-conts-column';

export function accountOrderNewer(accountAt: string | null | undefined, browserAt: string | null): boolean {
  return !!accountAt && (!browserAt || accountAt > browserAt);
}

export const viewKeepsColumns = (layout: { columns?: readonly unknown[] | null }) => !!layout.columns?.length;

export function layoutKeys(userId: string | null | undefined, table: string) {
  const who = userId || 'anon';
  return { columns: `dt:${table}:columns:${who}`, at: `dt:${table}:columnsAt:${who}`, legacy: `dt:${table}:columns` };
}
export type LayoutKeys = ReturnType<typeof layoutKeys>;

export function readLayout(storage: Pick<Storage, 'getItem'> | null, keys: LayoutKeys): LayoutColumn[] | null {
  try {
    const v = storage?.getItem(keys.columns) ?? storage?.getItem(keys.legacy) ?? null;
    const parsed: unknown = v ? JSON.parse(v) : null;
    return Array.isArray(parsed) ? parsed as LayoutColumn[] : null;
  } catch { return null; }
}

export function columnControls(o: { noToolbar?: boolean; noColumns?: boolean; desk: boolean; visible: number }): { drag: boolean; account: boolean } {
  const changeable = !o.noToolbar && !o.noColumns;
  return { drag: changeable && o.visible > 1, account: changeable && o.desk };
}

export function columnSaver<T>(send: (cols: T) => Promise<string | null>, onSaved: (at: string) => void, delayMs = 800) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { cols: T } | null = null;
  let onTheWay = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!waiting) return;
    const { cols } = waiting;
    waiting = null;
    onTheWay++;
    queue = queue.then(() => send(cols)).then(at => { if (at) onSaved(at); }, () => {}).finally(() => { onTheWay--; });
  };
  return {
    schedule(cols: T) { waiting = { cols }; if (timer) clearTimeout(timer); timer = setTimeout(flush, delayMs); },
    flush,
    pending: () => !!waiting || onTheWay > 0,
  };
}
