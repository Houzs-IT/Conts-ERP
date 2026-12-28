export const CONNECT_DELIVERY_AUTOMATION = 'New Delivery Follow-up';

export interface ConnectConfig {
  CONNECT_WEBHOOK_URL?: string;
  CONNECT_WEBHOOK_KEY?: string;
}

export interface ConnectOrder {
  ref: string;
  branding: string;
  deliveryDate: string;
}

export interface ConnectContact {
  phone: string;
  name: string;
  automation: string;
  attributes: Record<string, string>;
}

export interface ConnectResult {
  ok: boolean;
  httpCode: number | null;
  error: string | null;
}

export function isConnectConfigured(env: ConnectConfig): boolean {
  return Boolean(env.CONNECT_WEBHOOK_URL && env.CONNECT_WEBHOOK_KEY);
}

export function buildDeliveryFollowUp(
  phone: string,
  name: string,
  orders: ConnectOrder[],
): ConnectContact {
  const attributes: Record<string, string> = {
    full_name: name,
    order_total: String(orders.length),
  };
  orders.forEach((o, i) => {
    const n = i + 1;
    attributes[`ref_${n}`] = o.ref;
    attributes[`delivery_date_${n}`] = o.deliveryDate;
    attributes[`brand_${n}`] = o.branding;
  });
  return { phone, name, automation: CONNECT_DELIVERY_AUTOMATION, attributes };
}

export async function postConnectContact(
  env: ConnectConfig,
  contact: ConnectContact,
): Promise<ConnectResult> {
  const base = String(env.CONNECT_WEBHOOK_URL ?? '').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/api/webhooks/erp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-connect-key': String(env.CONNECT_WEBHOOK_KEY ?? ''),
      },
      body: JSON.stringify(contact),
    });
    if (res.ok) return { ok: true, httpCode: res.status, error: null };
    const error = (await res.text().catch(() => '')).slice(0, 300) || `HTTP ${res.status}`;
    return { ok: false, httpCode: res.status, error };
  } catch (e) {
    return { ok: false, httpCode: null, error: String((e as Error)?.message ?? e).slice(0, 300) };
  }
}
