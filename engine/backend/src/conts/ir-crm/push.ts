// Conts only: tells the IR CRM which SKUs changed, seconds after the save (user, 23 Dec 2026: "erp 改了价格，crm 马上改").
//
// The database notes the changed codes (mig 0530). After any successful save this sends them, and the CRM reads those SKUs
// back from /api/conts-ir-crm/skus/lookup, so what it keeps is always what the ERP says at that moment. It runs after the
// answer went out and never fails a save. What the CRM did not take stays noted and goes with the next save; the CRM also
// reads the whole list every hour.
import type { Context, Next } from "hono";
import { createClient } from "../../db/complete-client";
import type { Env } from "../../types";

export const PUSH_CODES = 100;
const ROUNDS = 20;

export interface ChangeStore {
  take(limit: number): Promise<Array<{ code: string; seq: number }>>;
  /** Marks these as told, unless they changed again since. */
  done(codes: string[], upTo: number): Promise<void>;
}

export async function sendChanges(store: ChangeStore, tell: (codes: string[]) => Promise<boolean>): Promise<number> {
  let sent = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const rows = await store.take(PUSH_CODES);
    if (!rows.length) break;
    const codes = rows.map((r) => r.code);
    if (!(await tell(codes))) break;
    await store.done(codes, Math.max(...rows.map((r) => Number(r.seq))));
    sent += codes.length;
    if (rows.length < PUSH_CODES) break;
  }
  return sent;
}

export const pushConfigured = (env: Pick<Env, "IR_CRM_KEY" | "IR_CRM_URL">) => /^https:\/\//.test(env.IR_CRM_URL ?? "") && (env.IR_CRM_KEY ?? "").trim().length >= 32;

async function push(env: Env): Promise<void> {
  const scm = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }).schema("scm");
  await sendChanges({
    async take(limit) {
      const { data, error } = await scm.from("ir_crm_sku_changes").select("code, seq").eq("pending", true).order("seq", { ascending: true }).limit(limit);
      if (error) throw new Error(error.message);
      return data as Array<{ code: string; seq: number }>;
    },
    async done(codes, upTo) {
      const { error } = await scm.from("ir_crm_sku_changes").update({ pending: false }).in("code", codes).lte("seq", upTo);
      if (error) throw new Error(error.message);
    },
  }, async (codes) => {
    const res = await fetch(`${new URL(env.IR_CRM_URL!).origin}/api/conts/skus`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${env.IR_CRM_KEY!.trim()}`, "content-type": "application/json" }, body: JSON.stringify({ codes }),
    });
    if (!res.ok) console.warn("[ir-crm] push refused", res.status);
    return res.ok;
  });
}

/** After a successful save, tells the CRM what changed. */
export function irCrmKick(run: (env: Env) => Promise<void> = push) {
  return async (c: Context<{ Bindings: Env }>, next: Next) => {
    await next();
    try {
      if (["GET", "HEAD", "OPTIONS"].includes(c.req.method.toUpperCase()) || c.res.status < 200 || c.res.status > 299 || !pushConfigured(c.env)) return;
      c.executionCtx.waitUntil(run(c.env).catch((e: unknown) => console.warn("[ir-crm] push", e instanceof Error ? e.message : "failed")));
    } catch (e) {
      console.warn("[ir-crm] kick", e instanceof Error ? e.message : "failed");
    }
  };
}
