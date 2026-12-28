import { type Env, all, mytToday } from './db';
import { hasAirbnbRecon, loadMonth } from '../api/airbnb-recon/index';
import { movedUnits } from './unitMoves';

export async function unconfirmedRevenue(env: Env, month: string): Promise<{ byUnit: Map<string, number>; files: number }> {
  const byUnit = new Map<string, number>();
  if (!(await hasAirbnbRecon(env))) return { byUnit, files: 0 };
  const [recon, decided, files] = await Promise.all([
    loadMonth(env, month, mytToday()),
    all<{ code: string }>(env, 'SELECT code FROM airbnb_recon_decisions WHERE month = ?', month),
    all<{ n: number }>(env, 'SELECT count(*)::int AS n FROM airbnb_recon_files WHERE month = ?', month),
  ]);
  const done = new Set(decided.map(d => d.code));
  const waiting = recon.recon.lines.filter(l => l.needsConfirm && !done.has(l.code));
  const moved = await movedUnits(env, waiting.flatMap(l => l.stays.map(s => s.id)));
  for (const l of waiting) {
    for (const unitId of new Set(l.stays.flatMap(s => moved.get(s.id) ?? [s.unitId]))) byUnit.set(unitId, (byUnit.get(unitId) ?? 0) + 1);
  }
  return { byUnit, files: Number(files[0]?.n ?? 0) };
}
