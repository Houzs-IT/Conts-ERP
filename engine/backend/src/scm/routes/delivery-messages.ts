import { Hono } from 'hono';
import { z } from 'zod';
import type { Env, Variables } from '../env';
import { activeCompanyId, scopeToAllowedCompanies } from '../lib/companyScope';
import { supabaseAuth } from '../middleware/auth';
import { effectiveSoDelivery, type SoDeliveryDateRow } from '../shared';
import {
  isConnectConfigured,
  buildDeliveryFollowUp,
  postConnectContact,
  type ConnectOrder,
} from '../../services/connect';

export const deliveryMessages = new Hono<{ Bindings: Env; Variables: Variables }>();

deliveryMessages.use('*', supabaseAuth);

function normalizePhone(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? `+${digits}` : null;
}

export function payloadDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

const sendSchema = z.object({
  docNos: z.array(z.string().min(1)).min(1).max(200),
});

deliveryMessages.post('/send', async (c) => {
  if (!isConnectConfigured(c.env)) {
    return c.json({
      error: 'not_configured',
      reason: 'Houzs Connect is not configured yet — set the CONNECT_WEBHOOK_URL and CONNECT_WEBHOOK_KEY secrets to enable sending.',
    }, 503);
  }

  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = sendSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', reason: parsed.error.message }, 400);
  const docNos = [...new Set(parsed.data.docNos)];

  const sb = c.get('supabase');
  const user = c.get('user') as { id?: string } | null;

  const { data: rowsRaw, error: readErr } = await scopeToAllowedCompanies(
    sb.from('mfg_sales_orders')
      .select('doc_no, linked_ac_docno, debtor_name, phone, branding, customer_delivery_date, amended_delivery_date')
      .in('doc_no', docNos),
    c,
  );
  if (readErr) return c.json({ error: 'load_failed', reason: readErr.message }, 500);
  const rows = (rowsRaw ?? []) as Array<Record<string, unknown>>;

  const byDoc = new Map(rows.map((r) => [String(r.doc_no), r]));
  const skipped: Array<{ docNo: string; reason: string }> = [];
  const byPhone = new Map<string, Array<Record<string, unknown>>>();
  for (const docNo of docNos) {
    const r = byDoc.get(docNo);
    if (!r) { skipped.push({ docNo, reason: 'not_found' }); continue; }
    const phone = normalizePhone(r.phone);
    if (!phone) { skipped.push({ docNo, reason: 'no_phone' }); continue; }
    const arr = byPhone.get(phone) ?? [];
    arr.push(r);
    byPhone.set(phone, arr);
  }

  const sent: Array<{ phone: string; docNos: string[]; httpCode: number }> = [];
  const failed: Array<{ phone: string; docNos: string[]; error: string }> = [];

  for (const [phone, group] of byPhone) {
    const groupDocs = group.map((r) => String(r.doc_no));
    const orders: ConnectOrder[] = group.map((r) => ({
      ref: String(r.linked_ac_docno ?? r.doc_no ?? ''),
      branding: String(r.branding ?? ''),
      deliveryDate: payloadDate(effectiveSoDelivery(r as SoDeliveryDateRow)),
    }));
    const contact = buildDeliveryFollowUp(phone, String(group[0]?.debtor_name ?? ''), orders);

    const result = await postConnectContact(c.env, contact);

    const batchId = crypto.randomUUID();
    try {
      await sb.from('wa_message_log').insert(groupDocs.map((docNo) => ({
        batch_id: batchId,
        company_id: activeCompanyId(c) ?? null,
        doc_no: docNo,
        phone,
        payload: JSON.stringify(contact),
        http_code: result.httpCode,
        success: result.ok,
        error: result.error,
        source: 'delivery-planning',
        created_by: user?.id ?? null,
      })));
    } catch (e) {
      console.warn(`[delivery-messages] log insert failed: ${String((e as Error).message).slice(0, 120)}`);
    }

    if (result.ok) sent.push({ phone, docNos: groupDocs, httpCode: result.httpCode ?? 0 });
    else failed.push({ phone, docNos: groupDocs, error: result.error ?? 'send failed' });
  }

  return c.json({ sent, failed, skipped });
});

const statusesSchema = z.object({
  docNos: z.array(z.string().min(1)).min(1).max(1000),
});

deliveryMessages.post('/statuses', async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = statusesSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', reason: parsed.error.message }, 400);
  const docNos = [...new Set(parsed.data.docNos)];

  const sb = c.get('supabase');
  const { data, error } = await sb.from('wa_message_log')
    .select('doc_no, success, http_code, created_at')
    .eq('source', 'delivery-planning')
    .in('doc_no', docNos)
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const statuses: Record<string, { success: boolean; http_code: number | null; created_at: string }> = {};
  for (const r of (data ?? []) as Array<{ doc_no: string; success: boolean; http_code: number | null; created_at: string }>) {
    if (!(r.doc_no in statuses)) {
      statuses[r.doc_no] = { success: !!r.success, http_code: r.http_code ?? null, created_at: r.created_at };
    }
  }
  return c.json({ statuses });
});

export default deliveryMessages;
