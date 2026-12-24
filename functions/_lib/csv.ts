import { csvSafe } from '../../engine/frontend/src/vendor/shared/format';
export { csvSafe };

/** One CSV cell, always quoted, formula-guarded. */
export const csvCell = (v: unknown) => `"${csvSafe(String(v ?? '')).replace(/"/g, '""')}"`;
