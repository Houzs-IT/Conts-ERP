/**
 * The Postgres side of the AI action switches (functions/_lib/mcpSwitches.ts): settings rows '1' / '0', changed in
 * ONE transaction with their audit rows (db.ts transaction: an audit row that fails inside it fails the whole, so no
 * switch changes without its row).
 */
import { type Env, all, audit, nowIso, one, run, transaction } from './db';
import { actionsEnabled, catalogSwitches, changeReady, mcpActionsReady, writeKindsReady, writeSwitches } from './mcpStore';
import { HIGH_SWITCH_KEY, WRITE_MODULES, moduleSwitchKey } from './mcpCatalog';
import { WRITE_ACTIONS, writeSettingKey } from './mcpWrite';
import {
  HISTORY_PAGE_SIZE, MAIN_SWITCH_KEY, OLD_SWITCH_AUDIT_ACTIONS, SWITCH_AUDIT_ACTION, actionsState, historyChange,
  type HistoryRow, type Readiness, type SwitchStore,
} from './mcpSwitches';

/** Every switch change waits for the one before it (released when its transaction ends). */
const LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtext('pos.ai_connector.switches'))";
const UPSERT_SQL = 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at';

export function pgSwitchStore(env: Env, actor: { actorId: string; actorLabel: string }): SwitchStore {
  return {
    transaction: fn => transaction(env, tx => fn({
      lock: () => run(tx, LOCK_SQL),
      readOn: async keys => {
        const rows = await all<{ key: string; value: string }>(tx, `SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(', ')})`, ...keys);
        return new Set(rows.filter(r => r.value === '1').map(r => r.key));
      },
      write: (key, on) => run(tx, UPSERT_SQL, key, on ? '1' : '0', nowIso()),
      audit: row => audit(tx, {
        ...actor, action: SWITCH_AUDIT_ACTION, entityTable: 'settings', entityId: row.key,
        before: { enabled: row.before }, after: { enabled: row.after, ...(row.note ? { note: row.note } : {}) },
      }),
    })),
  };
}

export async function switchReadiness(env: Env): Promise<Readiness> {
  const actions = await mcpActionsReady(env);
  return { actions, named: actions && await writeKindsReady(env), catalog: actions && await changeReady(env) };
}

/** The overview's `actions` (functions/api/ai-connector/admin/overview.ts and the switch routes' replies). */
export async function readActionsState(env: Env) {
  const ready = await switchReadiness(env);
  const on = new Set<string>();
  if (ready.actions && await actionsEnabled(env)) on.add(MAIN_SWITCH_KEY);
  if (ready.named) for (const [a, v] of Object.entries(await writeSwitches(env))) if (v) on.add(writeSettingKey(a as typeof WRITE_ACTIONS[number]));
  if (ready.catalog) {
    const cat = await catalogSwitches(env);
    for (const m of WRITE_MODULES) if (cat.modules[m]) on.add(moduleSwitchKey(m));
    if (cat.high) on.add(HIGH_SWITCH_KEY);
  }
  return actionsState(ready, on);
}

const HISTORY_ACTIONS = [SWITCH_AUDIT_ACTION, ...OLD_SWITCH_AUDIT_ACTIONS];
const HISTORY_WHERE = `entity_table = 'settings' AND action IN (${HISTORY_ACTIONS.map(() => '?').join(', ')})`;

/** One page of Change history, newest first. */
export async function readSwitchHistory(env: Env, page: number) {
  const [rows, total] = await Promise.all([
    all<HistoryRow>(env, `SELECT id, occurred_at, actor_label, entity_id, before_state, after_state FROM audit_log
      WHERE ${HISTORY_WHERE} ORDER BY occurred_at DESC, id DESC LIMIT ? OFFSET ?`, ...HISTORY_ACTIONS, HISTORY_PAGE_SIZE, (page - 1) * HISTORY_PAGE_SIZE),
    one<{ n: number | string }>(env, `SELECT count(*) AS n FROM audit_log WHERE ${HISTORY_WHERE}`, ...HISTORY_ACTIONS),
  ]);
  return { page, pageSize: HISTORY_PAGE_SIZE, total: Number(total?.n ?? 0), changes: rows.map(historyChange) };
}
