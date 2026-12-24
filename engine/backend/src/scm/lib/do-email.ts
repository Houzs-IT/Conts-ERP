import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../env';
import { sendEmail, documentEmailHtml, isChannelEnabled } from '../../services/email';
import { getBrandingForCompany } from '../../services/branding';

const DO_EMAIL_COLS =
  'id, company_id, do_number, email, debtor_name, do_email_sent_at, ' +
  'address1, address2, city, postcode, state, ' +
  'customer_delivery_date, expected_delivery_at, driver_name, vehicle';

export interface DoEmailRow {
  id: string;
  company_id: number | string | null;
  do_number: string | null;
  email: string | null;
  debtor_name: string | null;
  do_email_sent_at: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  postcode: string | null;
  state: string | null;
  customer_delivery_date: string | null;
  expected_delivery_at: string | null;
  driver_name: string | null;
  vehicle: string | null;
}

export function buildDeliveryOrderEmail(
  row: DoEmailRow,
  companyName: string,
): { to: string; subject: string; html: string } | null {
  const to = (row.email ?? '').trim();
  if (!to || !to.includes('@')) return null;

  const docNo = row.do_number ?? row.id;
  const addr = [row.address1, row.address2, row.city, row.postcode, row.state]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join(', ');

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Delivery Order', value: docNo },
  ];
  if (addr) rows.push({ label: 'Delivery To', value: addr });
  const scheduled = row.customer_delivery_date || row.expected_delivery_at;
  rows.push({ label: 'Scheduled', value: scheduled || 'To be confirmed' });
  if (row.driver_name) rows.push({ label: 'Driver', value: row.driver_name });
  if (row.vehicle) rows.push({ label: 'Lorry', value: row.vehicle });

  return {
    to,
    subject: `${companyName} — Delivery Order ${docNo}`,
    /* documentEmailHtml INLINES the whole summary and escapes every interpolated
       value. No attachment and no portal link yet: the owner's "之後可能也會要附件"
       is a LATER want, and neither is foreclosed — SendOptions.attachments is
       already forwarded to Resend (email.ts:233) and documentEmailHtml already
       takes a viewLink. See the note on attachments at the call site. */
    html: documentEmailHtml({
      docTypeLabel: 'Delivery Order',
      docNo,
      recipientName: row.debtor_name || 'Customer',
      rows,
      companyName,
      note: 'Your order is on its way and will arrive as scheduled above.',
    }),
  };
}

export async function maybeSendDeliveryOrderEmail(
  sb: SupabaseClient<any, any, any>,
  env: Env,
  deliveryOrderId: string,
): Promise<string | null> {
  try {
    /* THE GATE — FIRST, before reading or writing anything. Seeded OFF (mig
       098:22-25) and fail-closed (email.ts FAIL_CLOSED_PURPOSES), so a missing
       row reads OFF too. Checked here and not only inside sendEmail, because the
       claim below is a WRITE: with the toggle off this must do literally nothing
       — no send, no claim, no stamp, no "add an email" nag about a switched-off
       feature, and (being first) not even a read of the DO. Off costs the two
       app_settings reads isChannelEnabled makes, and touches delivery_orders
       zero times. */
    if (!(await isChannelEnabled(env, 'delivery_order'))) return null;

    const { data, error } = await sb
      .from('delivery_orders')
      .select(DO_EMAIL_COLS)
      .eq('id', deliveryOrderId)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as unknown as DoEmailRow;

    if (row.do_email_sent_at) return null;

    if (!(row.email ?? '').trim()) {
      return 'No delivery email was sent: this customer has no email address on the order.';
    }

    const branding = await getBrandingForCompany(env, row.company_id ?? null);
    const msg = buildDeliveryOrderEmail(row, branding.companyName);
    if (!msg) return null;

    /* Concurrent double-confirm — two callers can both read do_email_sent_at as
       null and both reach here. CLAIM the row atomically: Postgres serialises
       the two UPDATEs and the `.is(null)` filter means exactly one gets a row
       back; the loser sees no row and returns without sending. Same shape as the
       CANCELLED transition's atomic guard (delivery-orders-mfg.ts:3745).
       The claim writes the real send time, not a sentinel, so the column never
       holds a fabricated value — and it is RELEASED below if the send does not
       actually happen. */
    const claimedAt = new Date().toISOString();
    const { data: claimed } = await sb
      .from('delivery_orders')
      .update({ do_email_sent_at: claimedAt })
      .eq('id', deliveryOrderId)
      .is('do_email_sent_at', null)
      .select('id')
      .maybeSingle();
    if (!claimed) return null;

    const result = await sendEmail(env, {
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      purpose: 'delivery_order',
      refType: 'delivery_order',
      companyCode: row.company_id != null ? String(row.company_id) : null,
    });

    if (result.status === 'sent') return null;

    /* NOT sent → RELEASE the claim, so the stamp only ever means "this customer
       was successfully emailed at this time".
         'skipped' — the channel went off between the check and the send, or the
           recipient/API key vanished. Nothing was enqueued (sendEmail returns
           before the outbox insert), so releasing cannot double-send, and it
           leaves a later confirm free to notify once the toggle is on.
         'error'   — the FIRST delivery attempt failed, but sendEmail already
           enqueued the message to email_outbox and the five-minute cron drains
           it (up to 3 attempts). Releasing is still safe from a double-send:
           the pre-ship to DISPATCHED transition cannot repeat, because a
           shipped DO is barred from falling back to a pre-ship status
           (delivery-orders-mfg.ts:3708), so there is no second confirm to fire
           on. The honest cost, recorded rather than hidden: if the outbox retry
           later succeeds, this DO's stamp stays null though the customer WAS
           emailed — a FALSE NEGATIVE. That is the safe direction (it under-
           claims, never over-claims), and email_outbox + email_log carry the
           real delivery truth. */
    await sb
      .from('delivery_orders')
      .update({ do_email_sent_at: null })
      .eq('id', deliveryOrderId)
      .eq('do_email_sent_at', claimedAt)
      .select('id')
      .maybeSingle();

    if (result.status === 'error') {
      return `The delivery email to ${msg.to} did not go out on the first try. It will be retried automatically.`;
    }
    return null;
  } catch {
    return null;
  }
}
