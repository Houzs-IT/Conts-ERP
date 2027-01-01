import { type Env, afterResponse } from '../functions/_lib/db';
import { CRON, SCHEDULE, runJobs } from '../functions/_lib/cronJobs';
import { timersUnderSwitch } from '../functions/_lib/systemUpgradeTimers';

/**
 * Cron worker (theconts-cron). Deployed separately from Pages: `node scripts/cron-deploy.mjs` (steps in its header).
 * Pages Functions route by file path, so this cannot live in functions/; it shares the same database (Hyperdrive)
 * and the same job code as the local dry run (scripts/cron-dry-run.mjs), functions/_lib/cronJobs.ts.
 *
 *   * * * * *      Channex outbox: retries and anything the request-time flush missed
 *   *\/5 * * * *   HostPlatform: pull the reservations it changed since the last run; "Guest has left" by itself at the checkout time;
 *                  Mail Center email retries in the engine
 *   *\/15 * * * *  email / WhatsApp outbox (quiet hours, retries); calendar blocks of finished repair jobs; Airbnb guest reviews;
 *                  AI Connector morning briefs + urgent alerts (asks the website: POST /api/mcp/proactive/tick)
 *   0 * * * *      overdue cleans and repairs, statements finalised but unsent; the meeting-room staff list to the IT Hub
 *   0 0 * * *      the 08:00 "today" digest for operations
 *
 * Each trigger's jobs are idempotent: a run that is repeated or overlaps another does no harm.
 */
export default {
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    if (!SCHEDULE[event.cron]) return;
    // One database client for the whole run, closed when it ends (db.ts afterResponse). Outside a request each statement
    // used to open and close a client of its own, and a job's parallel reads opened several at once.
    afterResponse(p => ctx.waitUntil(p), () => timersUnderSwitch(env, event.cron, CRON.everyMinute, async cron => {
      for (const j of await runJobs(env, SCHEDULE[cron] ?? [])) if (j.error) console.error(`${j.job}: ${j.error}`);
    }));
  },
};
