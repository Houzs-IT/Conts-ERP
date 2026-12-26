/* The lines of the System health history feed (card W-E, 26 Dec 2026). The walk found raw log lines there: "Lee Wei
   Siang access rules insert - access rules - c23f4d8e-078" (W8-29). Each line is now one sentence, the record named by
   its name. The words for a named action are the record History panel's (components/RecordHistory.tsx, passed in as
   `known`); the feed has no page to say "this" about, so the record's name takes that place. */

/** What migration 0473's trigger writes (action "<table>.insert|update|delete"), by its table. */
const ROW_NOUN: Record<string, string> = {
  reservations: 'a reservation', guests: 'a guest', booking_payments: 'a payment on a reservation',
  issued_documents: 'an invoice or receipt', tasks: 'a cleaning job', task_cleaners: 'a cleaner on a cleaning job',
  maintenance_issues: 'a maintenance job', maintenance_windows: 'a maintenance visit', owner_statements: 'an owner statement',
  statement_lines: 'a line on an owner statement', statement_units: 'a unit on an owner statement',
  owner_adjustments: 'an owner adjustment', payouts: 'an owner payout', expenses: 'an expense', owners: 'an owner',
  owner_bank_accounts: "an owner's bank account", users: 'an account', role_access: "a role's access",
  access_rules: 'an access rule', person_category_access: "a person's product categories",
  department_category_access: "a department's product categories",
};
const ROW_VERB: Record<string, string> = { insert: 'added', update: 'changed', delete: 'removed' };

/* Named actions nobody has worded yet, from the last part of the code: "rate_card.delete" reads "deleted a rate card". */
const TAIL_VERB: Record<string, string> = {
  create: 'added', update: 'changed', delete: 'deleted', remove: 'removed', import: 'imported', export: 'exported',
  cancel: 'cancelled', approve: 'approved', reject: 'rejected', send: 'sent', reveal: 'viewed',
};

const words = (code: string) => code.replace(/[_.]+/g, ' ').trim().toLowerCase();
const article = (noun: string) => (/^[aeiou]/.test(noun) ? `an ${noun}` : `a ${noun}`);

/** A database-row entry in words ("added an access rule"); null for any other action, including a named one that
 *  happens to end the same way ("rate_card.delete"). */
export function rowPhrase(action: string): string | null {
  const m = /^([a-z_]+)\.(insert|update|delete)$/.exec(action);
  return m && ROW_NOUN[m[1]] ? `${ROW_VERB[m[2]]} ${ROW_NOUN[m[1]]}` : null;
}

const PERSON = /\bthis (person|guest|owner)\b/;
const THIS: Record<string, string> = { reservation: 'a reservation', unit: 'a unit', job: 'a job', department: 'a department', person: 'a person', guest: 'a guest', owner: 'an owner' };

/** The rest of the feed's sentence after the person's name: "invited W8 Walk Test", "added an access rule: Sales". */
export function feedPhrase(action: string, record: string | null, known: (action: string) => string | undefined): string {
  const tail = /\.([a-z_]+)$/.exec(action)?.[1] ?? '';
  const head = action.includes('.') ? action.slice(0, action.lastIndexOf('.')) : '';
  const base = rowPhrase(action) ?? known(action)
    ?? (TAIL_VERB[tail] && head ? `${TAIL_VERB[tail]} ${article(words(head))}` : `recorded: ${words(action)}`);
  if (record && PERSON.test(base)) return base.replace(PERSON, record);
  const general = base.replace(/\bthis (reservation|unit|job|department|person|guest|owner)\b/, (_m, n: string) => THIS[n]);
  return record ? `${general}: ${record}` : general;
}
