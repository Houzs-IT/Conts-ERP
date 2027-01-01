import type { Env } from './db';
import type { UpgradeHome } from '../../engine/backend/src/conts/system-upgrade/state';

/** The website's and the timer worker's settings for the maintenance switch, and the store that keeps its last state. */
export const upgradeHome = (env: Env): UpgradeHome =>
  ({ SYSTEM_UPGRADE_CODE: env.SYSTEM_UPGRADE_CODE, SYSTEM_UPGRADE_FORCE_OPEN_UNTIL: env.SYSTEM_UPGRADE_FORCE_OPEN_UNTIL, files: env.MEDIA });
