/** The timer worker during maintenance (worker/scheduled.ts). From the announced time on no timer starts; each one
 *  missed is written down and runs once after the opening. Every job may run twice, so an overlap does no harm. */
import type { Env } from './db';
import { upgradeHome } from './systemUpgradeHome';
import { upgradeCode, upgradeKey, upgradeStatus } from '../../engine/backend/src/conts/system-upgrade/state';
import { openedAt, timersPaused, UPGRADE_STATUS_PATH } from '../../engine/backend/src/conts/system-upgrade/door';

const MINUTE = 60_000;
/** Long enough for a timer worker that was itself stopped for some days. */
const LOOK_FOR_MS = 7 * 24 * 60 * MINUTE;
const KNOCK_FOR_MS = 10 * MINUTE;

/** The website and the engine put back what waited when somebody asks them something; at night nobody may. */
const knock = (env: Env) => Promise.allSettled([env.APP_ORIGIN, env.SCM_ENGINE_API].filter(Boolean)
  .map(base => fetch(`${base!.trim().replace(/\/+$/, '')}${UPGRADE_STATUS_PATH}`, { signal: AbortSignal.timeout(10_000) }).then(r => r.body?.cancel())));

/** `everyMinute` is the trigger that also runs what was missed. */
export async function timersUnderSwitch(env: Env, cron: string, everyMinute: string, start: (cron: string) => Promise<void>): Promise<void> {
  const home = upgradeHome(env);
  const code = upgradeCode(home);
  if (!code) return start(cron);
  const status = await upgradeStatus(home, code, null, 0);
  const missed = upgradeKey(code, 'missed/');
  if (timersPaused(status)) {
    console.log('[system-upgrade] maintenance: this timer waits', cron);
    await home.files?.put(missed + encodeURIComponent(cron), '').catch((e: unknown) => console.error('[system-upgrade] a missed timer could not be written down', e));
    return;
  }
  const opened = openedAt(status);
  if (cron === everyMinute && home.files && opened !== null && (status.forcedOpen || Date.now() - opened < LOOK_FOR_MS)) {
    if (Date.now() - opened < KNOCK_FOR_MS) await knock(env);
    try {
      for (const { key } of (await home.files.list({ prefix: missed })).objects) {
        const late = decodeURIComponent(key.slice(missed.length));
        if (late !== cron) await start(late);
        await home.files.delete(key);
      }
    } catch (e) {
      console.error('[system-upgrade] missed timers were not all run; the next minute goes on', e);
    }
  }
  await start(cron);
}
