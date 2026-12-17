import { mayBillCleaning } from '../../../../_lib/cleaningPowers';
import { type Env, all, json, fail } from '../../../../_lib/db';
import { requireSession, isFieldRole } from '../../../../_lib/auth';
import { forwardClaims } from '../../../../_lib/claimsForward';
import { knownInvoice } from '../../../../_lib/cleaningBilling';

/** GET /api/housekeeping/cleaning-invoices/:id — one cleaning invoice as the engine keeps it, with the jobs billed on it
 *  (the AI Connector's "before" for adding a job or changing the total). The same access as changing it. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Cleaning invoices are changed by the office.', 403);
  if (!mayBillCleaning(session)) return fail('FORBIDDEN', 'Outside billing is not in your access.', 403);
  const id = String(params.id);
  const known = await knownInvoice(env, id);
  if (!known) return fail('NOT_FOUND', 'No cleaning job is billed on that invoice.', 404);
  const jobs = await all<{ id: string; scheduled_for: string | null; cleaning_billed_sen: number | null }>(env,
    'SELECT id, scheduled_for::text AS scheduled_for, cleaning_billed_sen FROM tasks WHERE cleaning_invoice_id = ? ORDER BY scheduled_for, id', id);
  const res = await forwardClaims(env, session, 'GET', `/cleaning-invoices?ids=${encodeURIComponent(id)}`);
  if (!res.ok) return res;
  const invoice = ((await res.json<{ invoices?: unknown[] }>().catch(() => null))?.invoices ?? [])[0] ?? null;
  return json({ id, invoiceNo: known.invoiceNo, invoice, jobs: jobs.map(j => ({ id: j.id, day: j.scheduled_for, billedSen: j.cleaning_billed_sen })) });
};
