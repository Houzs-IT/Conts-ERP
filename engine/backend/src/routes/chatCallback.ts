import { Hono } from "hono";
import type { Env } from "../types";
import { timingSafeEqualStr } from "../services/auth";
import { checkRateLimit, clientIp } from "../middleware/rateLimit";
import { getSupabaseService, isSupabaseConfigured } from "../db/supabase";

const app = new Hono<{ Bindings: Env }>();

const CHAT_KEY_COMPANY = "HOUZS";

/** Shared-secret guard. Constant-time compare (the key should be 48 random
 *  chars — brute force is hopeless, but the comparison shouldn't leak match
 *  length anyway), a small failure delay, and a per-IP failure limiter so
 *  key-guessing costs real time and eventually 429s. Same shape as
 *  assrFormIntake's badIntakeKey; kept local rather than shared because the
 *  two endpoints must be able to diverge (different key, different company). */
async function badChatKey(c: any): Promise<Response | null> {
  const provided = c.req.header("X-Chat-Key") || "";
  const expected = c.env.CHAT_CALLBACK_KEY || "";
  if (expected && timingSafeEqualStr(provided, expected)) return null;
  const limited = await checkRateLimit(c, "chatcb_badkey", clientIp(c), 10, 900);
  await new Promise((r) => setTimeout(r, 250));
  if (limited) return limited;
  return c.json({ error: "unauthorized" }, 401);
}

/** Resolve a company code to its id. Three-state contract, identical to
 *  assrFormIntake.intakeCompany and scm/lib/companyScope:
 *   · { master: false }            — the companies master is not readable at
 *     all (pre-migration / the D1 test mirror). Single-company install, no
 *     second tenant to leak to, so the caller degrades to no predicate.
 *   · { master: true, id: null }   — the master IS readable and has no row for
 *     this code. That is a MISCONFIGURATION, not a legacy state, and the caller
 *     must REFUSE: falling back to "no predicate" would re-open the hole on the
 *     day someone renames a company code. */
async function chatCompany(
  db: D1Database,
  code: string,
): Promise<{ master: boolean; id: number | null }> {
  try {
    const row = await db
      .prepare(`SELECT id FROM companies WHERE code = ? LIMIT 1`)
      .bind(code)
      .first<{ id: number | string }>();
    return { master: true, id: row?.id != null ? Number(row.id) : null };
  } catch {
    return { master: false, id: null };
  }
}

function normalizePhone(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? `+${digits}` : null;
}

/** Trim to a bounded, LIKE-safe token. The callback id is interpolated into an
 *  idempotency LIKE below, so anything that is not [A-Za-z0-9_-] is dropped
 *  rather than escaped — chat's own ids are already in that alphabet, and a
 *  stray % or _ would silently widen the duplicate match. */
function safeId(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 120);
  return s || null;
}

const EVENTS = new Set(["confirm", "amend"]);

app.post("/", async (c) => {
  // company-scope: every read below IS scoped — chatCompany() resolves HOUZS
  // first and the predicate is applied as `.eq("company_id", company.id)` on
  // the next line of each statement, which this checker's per-statement
  // heuristic cannot see. It is conditional on purpose: company.id is null ONLY
  // in the master-unreadable state (the single-company install / the D1 test
  // mirror), where scm/lib/companyScope's own contract is "no predicate" —
  // writing `.eq('company_id', null)` there would be a malformed filter, not a
  // tighter one. The misconfiguration state (master readable, no HOUZS row) is
  // refused, not degraded.
  const denied = await badChatKey(c);
  if (denied) return denied;

  if (!isSupabaseConfigured(c.env)) {
    return c.json({ error: "not_configured", reason: "Supabase is not configured" }, 503);
  }

  let body: {
    callback_id?: string;
    event?: string;
    ref?: string;
    phone?: string;
    delivery_date?: string;
    reason?: string;
    note?: string;
  } | null = null;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object") {
    return c.json({ error: "invalid_json" }, 400);
  }

  const event = String(body.event ?? "").trim().toLowerCase();
  if (!EVENTS.has(event)) {
    return c.json({ error: "event must be 'confirm' or 'amend'" }, 400);
  }
  const docNo = String(body.ref ?? "").trim().slice(0, 64);
  if (!docNo) return c.json({ error: "ref (SO doc_no) is required" }, 400);

  const callbackId = safeId(body.callback_id);
  const phone = normalizePhone(body.phone);
  const requestedDate = String(body.delivery_date ?? "").trim().slice(0, 32) || null;
  const reason = String(body.reason ?? "").trim().slice(0, 200) || null;
  const note = String(body.note ?? "").trim().slice(0, 500) || null;

  const sb = getSupabaseService(c.env);

  // ── Company scope ───────────────────────────────────────────────────────
  // Resolved FIRST, before anything reads a row: the key speaks for HOUZS and
  // nothing else, so every query below carries its predicate. A doc that is
  // not Houzs's is a REFUSAL to notice, not a row to write. See the COMPANY
  // note at the top.
  const company = await chatCompany(c.env.DB, CHAT_KEY_COMPANY);
  if (company.master && company.id == null) {
    return c.json(
      { error: "misconfigured", reason: `no companies row for code ${CHAT_KEY_COMPANY}` },
      500,
    );
  }

  if (callbackId) {
    let dupeQuery = sb
      .from("wa_message_log")
      .select("id")
      .eq("source", "chat-callback")
      .like("payload", `%"callback_id":"${callbackId}"%`);
    if (company.id != null) dupeQuery = dupeQuery.eq("company_id", company.id);
    const { data: dupe, error: dupeErr } = await dupeQuery.limit(1);
    // NOT `data ?? []`. supabase-js does not throw: an unbound error here would
    // read a five-second blip as "not a duplicate" and write the customer's
    // answer twice — the exact class BUG-HISTORY 2026-07-17 records as money
    // collected twice at the door. If we cannot tell, we refuse and let chat
    // retry.
    if (dupeErr) {
      return c.json({ error: "load_failed", reason: dupeErr.message }, 500);
    }
    if (dupe && dupe.length > 0) {
      return c.json({ ok: true, duplicate: true, id: (dupe[0] as { id: string }).id });
    }
  }

  let soQuery = sb.from("mfg_sales_orders").select("doc_no, company_id").eq("doc_no", docNo);
  if (company.id != null) soQuery = soQuery.eq("company_id", company.id);
  const { data: soRows, error: soErr } = await soQuery.limit(1);
  if (soErr) {
    return c.json({ error: "load_failed", reason: soErr.message }, 500);
  }
  if (!soRows || soRows.length === 0) {
    // Deliberately the same answer for "no such SO" and "not this company's
    // SO": the caller holds a Houzs credential and must not be able to probe
    // which doc numbers exist elsewhere.
    return c.json({ error: "unknown_ref", reason: `no ${CHAT_KEY_COMPANY} order ${docNo}` }, 404);
  }

  const payload = JSON.stringify({
    callback_id: callbackId,
    event,
    ref: docNo,
    phone,
    requested_delivery_date: requestedDate,
    reason,
    note,
  });

  const { data: inserted, error: insErr } = await sb
    .from("wa_message_log")
    .insert({
      batch_id: crypto.randomUUID(),
      company_id: company.id,
      doc_no: docNo,
      phone: phone ?? "",
      payload,
      http_code: null,
      success: true,
      error: null,
      source: "chat-callback",
      created_by: null,
    })
    .select("id")
    .limit(1);

  if (insErr) {
    return c.json({ error: "log_failed", reason: insErr.message }, 500);
  }

  return c.json({
    ok: true,
    id: (inserted?.[0] as { id: string } | undefined)?.id ?? null,
    event,
    ref: docNo,
    recorded: true,
    applied: false,
  });
});

export default app;
