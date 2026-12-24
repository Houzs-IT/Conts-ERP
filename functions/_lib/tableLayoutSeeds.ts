import { type Env, run, nowIso } from './db';
import type { Layout } from './tableLayouts';

interface Seed { id: string; name: string; layout: Layout }
const view = (table: string, slug: string, name: string, filters: Record<string, string>, sort: string | null = null): Seed =>
  ({ id: `seed.${table}.${slug}`, name, layout: { columns: [], sort, pageSize: null, filters } });

export const SEEDS: Record<string, Seed[]> = {
  bookings: [
    view('bookings', 'arriving-today', 'Arriving today', { todo: 'arriving' }),
    view('bookings', 'checking-out-today', 'Checking out today', { todo: 'departing' }),
    view('bookings', 'currently-hosting', 'Currently hosting', { view: 'inhouse' }),
    view('bookings', 'unpaid-direct', 'Unpaid direct reservations', { todo: 'unpaid' }),
    view('bookings', 'payout-pending', 'Channel payout pending', { todo: 'payout' }),
    view('bookings', 'cancelled-this-month', 'Cancelled this month', { view: 'cancelled', cancelledFrom: '@month_start', cancelledTo: '@month_end' }),
    view('bookings', 'long-stays', 'Long stays (28+ nights)', { view: 'all', nightsMin: '28' }, 'stay:desc'),
  ],
  guests: [
    view('guests', 'missing-id', 'Missing ID with an upcoming reservation', { filter: 'missing_id' }),
    view('guests', 'repeat', 'Repeat guests', { filter: 'repeat' }, 'stays:desc'),
    view('guests', 'vip', 'VIP', { filter: 'vip' }),
  ],
};

const done = new Set<string>();

export async function seedCompanyViews(env: Env, table: string): Promise<void> {
  const seeds = SEEDS[table];
  if (!seeds || done.has(table)) return;
  const now = nowIso();
  await run(env, `INSERT INTO table_layouts (id, table_key, user_id, name, is_default, layout, created_by, created_at, updated_at)
    SELECT s.id, ?, NULL, s.name, false, s.layout, 'system', ?, ?
    FROM jsonb_to_recordset(?::text::jsonb) AS s(id text, name text, layout jsonb)
    WHERE NOT EXISTS (SELECT 1 FROM table_layouts t WHERE t.id = s.id)
      AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_table = 'table_layouts' AND a.entity_id = s.id AND a.action = 'table_view.delete')
    ON CONFLICT DO NOTHING`, table, now, now, JSON.stringify(seeds));
  done.add(table);
}
