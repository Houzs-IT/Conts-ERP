/** What one person may read of a history row. The History panel follows the same rule as the record's own screen:
 *  guest details are only said to be set or empty, cleaner pay and outside billing each need their own grant, repair
 *  amounts need Finance, and a cleaner or technician sees no money or client phone. Every route that returns audit
 *  before / after goes through here, because old rows cannot be rewritten (the trail is append-only). */
import { can, type Level } from './access';
import { isFieldRole } from './auth';
import { maskSecrets } from './auditMask';
import { maySeeCleanerPay, maySeeCleaningBilling } from './cleaningPowers';

export interface HistoryReader { role: string; levels?: Record<string, Level> }

// Keys are compared without case, underscores or dashes, as auditMask.ts does.
const GUEST_DETAILS = new Set(['idnumber', 'dateofbirth', 'email', 'phone', 'notes']);
const CLEANER_PAY = ['cleanerpay', 'internalcost', 'internalbasispoints'];
const OUTSIDE_BILLING = ['amountsen', 'totalsen', 'cleaningbilledsen'];
const FIELD_HIDDEN = [...OUTSIDE_BILLING, 'amount', 'externalphone', 'clientphone', 'phone'];
const REPAIR_MONEY = ['quotedamount', 'finalamount', 'contractoramount', 'internalcost', 'ownerprice', 'unitprice', 'amount', 'amountsen', 'totalsen'];

const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '');

function walk(v: unknown, each: (key: string, value: unknown) => [unknown] | null, depth = 0): unknown {
  if (depth > 20 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(x => walk(x, each, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const kept = each(norm(k), x);
    if (kept) out[k] = walk(kept[0], each, depth + 1);
  }
  return out;
}

function hiddenKeys(reader: HistoryReader, table: string, action: string): Set<string> {
  const keys: string[] = [];
  const cleaning = table === 'tasks' || action.startsWith('cleaning.');
  // A price list row does not say cleaning or maintenance, so its internal cost follows the cleaner pay grant too.
  if ((cleaning || table === 'service_items') && !maySeeCleanerPay(reader)) keys.push(...CLEANER_PAY);
  if (table === 'tasks' && !maySeeCleaningBilling(reader)) keys.push(...OUTSIDE_BILLING);
  if (table === 'tasks' && isFieldRole(reader.role)) keys.push(...FIELD_HIDDEN);
  if (table === 'maintenance_issues' && !can(reader, 'finance', 'view')) keys.push(...REPAIR_MONEY);
  return new Set(keys);
}

/** One row's before or after, as this reader may see it. */
export function historyView(reader: HistoryReader, table: string, action: string, state: unknown): unknown {
  const masked = maskSecrets(state);
  if (table === 'guests') {
    return walk(masked, (k, x) => [!GUEST_DETAILS.has(k) ? x : x === null || x === undefined || x === '' || x === 'empty' ? 'empty' : 'set']);
  }
  const hidden = hiddenKeys(reader, table, action);
  return hidden.size ? walk(masked, (k, x) => (hidden.has(k) ? null : [x])) : masked;
}
