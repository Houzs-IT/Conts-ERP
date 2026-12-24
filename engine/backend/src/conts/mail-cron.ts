import { Hono } from "hono";
import type { Env } from "../types";
import { drainEmailOutbox } from "../services/email";
import { backfillOutboundMessageIds } from "../lib/mail-threading";
import { DELIVERY_REFRESH_LIMIT, refreshOutboundDelivery } from "../lib/mail-delivery";
import { runMailAckEscalation } from "../lib/mail-acks";

type ContsEnv = Env & { CONTS_CRON_SECRET?: string };

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (e) {
    console.error(`[conts-cron ${name}]`, e);
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const app = new Hono<{ Bindings: ContsEnv }>();

app.post("/mail-outbox", async (c) => {
  const secret = c.env.CONTS_CRON_SECRET ?? "";
  if (secret.length < 16) return c.json({ error: "scheduled mail not configured" }, 503);
  const header = c.req.header("Authorization") ?? "";
  if (!same(header.startsWith("Bearer ") ? header.slice(7) : "", secret)) return c.json({ error: "Unauthorized" }, 401);
  const outbox = await step("email-outbox", () => drainEmailOutbox(c.env));
  const messageIds = await step("mail-message-ids", () => backfillOutboundMessageIds(c.env.DB, c.env, null, 10));
  const delivery = await step("mail-delivery", () => refreshOutboundDelivery(c.env.DB, c.env, DELIVERY_REFRESH_LIMIT, Date.now()));
  const acks = await step("mail-ack-escalation", () => runMailAckEscalation(c.env));
  const counts = "error" in outbox ? { processed: 0, sent: 0, failed: 0 } : outbox;
  return c.json({ ...counts, messageIds, delivery, acks });
});

export default app;
