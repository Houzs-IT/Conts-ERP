import { useCallback, useState } from "react";
import { api } from "../api/client";
import { useQuery } from "../hooks/useQuery";
import { fmtDateTime } from "../vendor/shared/format";

export const VP_STATUS_PATH = "/api/scm/venture-portal-feed/status";
export const VP_ROWS_PATH = "/api/scm/venture-portal-feed/rows";

export const VP_DEFAULT_RECEIVER_URL =
  "https://venture-portal-chi.vercel.app/api/erp/v1/sales-orders";

export const VP_KEY_PASTE_LINE =
  "Paste this in the Venture Portal › Revenue › Fair › Commission Calculation › Houzs ERP link. "
  + "Not shown again; generate a new one to rotate.";

export type VpRowStatus = "pending" | "sent" | "failed" | "skipped";

export interface VpMaskedSecret {
  set: boolean;
  length: number;
  tail: string;
  setAt: string | null;
}

export interface VpStatus {
  feed: { enabled: boolean; scope: "off" | "all" | number[]; configKey: string };
  connection: {
    url: string;
    since: string;
    secret: VpMaskedSecret;
    ready: boolean;
  };
  queue: {
    pending: number;
    sent: number;
    failed: number;
    skipped: number;
    maxAttempts: number;
    batch: number;
    lastSent: { doc_no: string; sent_at: string; portal_outcome: string | null } | null;
    lastError: { doc_no: string; last_error: string; attempts: number; updated_at: string } | null;
    oldestPending: { doc_no: string; created_at: string; attempts: number; last_error: string | null } | null;
  };
  canManage: boolean;
}

export interface VpRow {
  id: string;
  doc_no: string;
  op: string;
  status: VpRowStatus;
  attempts: number;
  last_error: string | null;
  portal_outcome: string | null;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

export type VpTone = "good" | "wait" | "bad" | "off";

export interface VpVerdict {
  tone: VpTone;
  headline: string;
  detail: string;
}

export function vpVerdict(s: VpStatus | null): VpVerdict {
  if (!s) return { tone: "wait", headline: "Checking", detail: "" };

  if (!s.feed.enabled) {
    return {
      tone: "off",
      headline: "Off — nothing is being sent",
      detail: "Until this is switched on, no sales order leaves this system and nothing piles up waiting.",
    };
  }
  if (!s.connection.url || !s.connection.secret.set) {
    return {
      tone: "wait",
      headline: "On, but not wired up yet",
      detail: "Deliveries start once the receiver address and the shared secret are both set. Anything already queued waits; nothing is lost.",
    };
  }
  if (s.queue.failed > 0) {
    return {
      tone: "bad",
      headline: `${s.queue.failed} ${s.queue.failed === 1 ? "order" : "orders"} could not be delivered`,
      detail: "These exist here and the portal has not got them, so commission is being worked out without them. Every row below says why.",
    };
  }
  const stale = vpOldestPendingHours(s);
  if (stale != null && stale >= 1) {
    return {
      tone: "bad",
      headline: `An order has been waiting ${Math.floor(stale)}h to be delivered`,
      detail: "An order is normally sent from the save itself, and a sweep every five minutes catches anything that missed. Waiting this long means neither is running.",
    };
  }
  if (s.queue.pending > 0) {
    return {
      tone: "wait",
      headline: `${s.queue.pending} waiting to be delivered`,
      detail: "These go out from the save itself; a sweep every five minutes collects anything left over.",
    };
  }
  return {
    tone: "good",
    headline: "Working — nothing waiting",
    detail: s.queue.sent > 0 ? `${s.queue.sent} delivered so far.` : "No order has needed delivering yet.",
  };
}

export function vpOldestPendingHours(s: VpStatus): number | null {
  const oldest = s.queue.oldestPending;
  if (!oldest) return null;
  const t = Date.parse(oldest.created_at);
  if (Number.isNaN(t)) return null;
  return (Date.now() - t) / 3_600_000;
}

export function vpScopeLabel(s: VpStatus | null): string {
  if (!s || !s.feed.enabled) return "Off";
  if (s.feed.scope === "all") return "Every company";
  if (Array.isArray(s.feed.scope)) {
    return s.feed.scope.length ? `Company ${s.feed.scope.join(", ")}` : "No company chosen";
  }
  return "Off";
}

/**
 * What the page says about the key, without ever being able to show it.
 *
 * The dots are the point: an operator has to be able to check that the key the
 * portal holds is the key this side generated, and four characters plus a
 * timestamp does that. Nothing here could render the key even if it wanted to —
 * GET /status does not carry it.
 *
 * "GENERATED", not "set": after this change the page has no way to put a key
 * there except Generate. PUT /secret still exists for pasting one through the
 * API, and a key arriving that way would read as generated — a single verb one
 * step off on a screen, in exchange for not adding a fourth config row and a
 * second read to answer it. The timestamp is exact either way.
 */
export function vpKeyLine(s: VpStatus | null): string {
  if (!s) return "";
  const k = s.connection.secret;
  if (!k.set) return "No API key yet. Generate one, then paste it in the Venture Portal.";
  const when = k.setAt ? ` · generated ${fmtDateTime(k.setAt)}` : "";
  return `Key ····${k.tail}${when}`;
}

export function vpReceiverDraft(s: VpStatus | null): string {
  return s?.connection.url || VP_DEFAULT_RECEIVER_URL;
}

export function vpReceiverHint(s: VpStatus | null): string {
  if (!s) return "";
  if (s.connection.url) {
    return "Saved. Must be https — a delivery carries a customer's name and every line's cost.";
  }
  return "The Venture Portal's own address, filled in for you. Not saved yet — press Save address to use it.";
}

export const VP_ROW_STATUS_LABEL: Record<VpRowStatus, string> = {
  pending: "Waiting",
  sent: "Delivered",
  failed: "Not delivered",
  skipped: "Out of scope",
};

export const VP_ROW_STATUS_TONE: Record<VpRowStatus, VpTone> = {
  pending: "wait",
  sent: "good",
  failed: "bad",
  skipped: "off",
};

export const VP_PORTAL_OUTCOME_LABEL: Record<string, string> = {
  applied: "Counted",
  duplicate: "Already had this version",
  stale: "Older than what it holds",
  held: "Delivered, but that month is locked",
  skipped: "Portal decided it needs nothing",
};

/**
 * A delivered row the portal did NOT apply is still delivered.
 *
 * The contract warns against conflating the two twice, and this is where a page
 * would do it: a bare tick on a `held` row would say the commission is counted
 * when it is not. So the outcome is rendered BESIDE the state, never instead
 * of it.
 */
export function vpOutcomeLine(row: VpRow): string | null {
  if (row.status !== "sent" || !row.portal_outcome) return null;
  return VP_PORTAL_OUTCOME_LABEL[row.portal_outcome] ?? row.portal_outcome;
}

export function vpRowTodo(row: VpRow): string | null {
  if (row.status !== "failed") return null;
  const e = row.last_error ?? "";
  if (/401/.test(e)) return "The portal is holding a different key. Generate a new one here, paste it in the Venture Portal, then re-send.";
  if (/503/.test(e)) return "The portal has no key of its own yet. Generate one here, paste it in the Venture Portal, then re-send.";
  if (/4(00|22)/.test(e)) return "The portal could not read this delivery. Whoever looks after the feed needs to see this one.";
  if (/gave up/.test(e)) return "It was tried several times and never got through. Re-send once the cause is fixed.";
  return "Re-send once the cause is fixed.";
}

export function useVpStatus(enabled = true) {
  return useQuery<VpStatus>(
    VP_STATUS_PATH,
    () => api.get<VpStatus>(VP_STATUS_PATH),
    [],
    { staleTime: 15_000, keepPreviousData: true, enabled },
  );
}

export function useVpRows(status: VpRowStatus | "all", enabled = true) {
  const qs = status === "all" ? "?limit=100" : `?status=${status}&limit=100`;
  return useQuery<{ rows: VpRow[] }>(
    VP_ROWS_PATH,
    () => api.get<{ rows: VpRow[] }>(`${VP_ROWS_PATH}${qs}`),
    [qs],
    { staleTime: 15_000, keepPreviousData: true, enabled },
  );
}

export interface VpNote {
  tone: VpTone;
  text: string;
}

export interface VpProbeResult {
  ok: boolean;
  status: number;
  body: string;
  reason?: string;
}

export function vpProbeNote(res: VpProbeResult): VpNote {
  if (res.ok) return { tone: "good", text: `Reached the portal. It answered: ${res.body.slice(0, 160)}` };
  if (res.reason === "not_configured") return { tone: "wait", text: "The receiver address or the API key is still empty." };
  if (res.status === 401) {
    return { tone: "bad", text: "The portal is holding a different key. Generate a new one here and paste it in the Venture Portal, then test again." };
  }
  if (res.status === 503) {
    return { tone: "wait", text: "The portal has no key of its own yet. Generate one here and paste it in the Venture Portal, then test again." };
  }
  return { tone: "bad", text: `Could not reach the portal (HTTP ${res.status})${res.reason ? `: ${res.reason}` : ""}` };
}

export function useVpActions(onChanged: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<VpNote | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);

  const run = useCallback(
    async (key: string, call: () => Promise<unknown>, say: (result: unknown) => VpNote) => {
      setBusy(key);
      setNote(null);
      try {
        const r = await call();
        setNote(say(r));
        onChanged();
      } catch (e) {
        const msg = (e as { message?: string } | undefined)?.message ?? String(e);
        setNote({ tone: "bad", text: `Not saved: ${msg}` });
      } finally {
        setBusy(null);
      }
    },
    [onChanged],
  );

  const saveConnection = useCallback(
    (url: string, since: string) =>
      run(
        "connection",
        () => api.put("/api/scm/venture-portal-feed/connection", { url, since }),
        () => ({ tone: "good", text: "Receiver address saved." }),
      ),
    [run],
  );

  const generateKey = useCallback(
    () =>
      run(
        "generate",
        async () => {
          const r = await api.post<{ secret: string }>(
            "/api/scm/venture-portal-feed/secret/generate",
            {},
          );
          setRevealedKey(r.secret);
          setKeyCopied(false);
          return r;
        },
        () => ({
          tone: "good",
          text: "A new API key is ready. Copy it now and paste it in the Venture Portal — it is not shown again. Until the portal holds the same key, deliveries are refused and that costs an order nothing: they go out on their own once the two agree.",
        }),
      ),
    [run],
  );

  const dismissKey = useCallback(() => {
    setRevealedKey(null);
    setKeyCopied(false);
  }, []);

  const copyKey = useCallback(async () => {
    const key = revealedKey;
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
      setKeyCopied(true);
    } catch {
      setKeyCopied(false);
      setNote({
        tone: "bad",
        text: "Could not reach the clipboard. Select the key above and copy it by hand — it is not shown again.",
      });
    }
  }, [revealedKey]);

  const saveScope = useCallback(
    (enabled: boolean, companies: number[] | "all") =>
      run(
        "scope",
        () => api.put("/api/scm/venture-portal-feed/scope", { enabled, companies }),
        () => ({
          tone: enabled ? "good" : "off",
          text: enabled
            ? "On. From now on a saved order is sent from the save itself, and anything already waiting leaves on the next sweep."
            : "Off. Nothing more is sent; anything already waiting stays waiting.",
        }),
      ),
    [run],
  );

  const probe = useCallback(
    () =>
      run(
        "probe",
        () => api.post<VpProbeResult>("/api/scm/venture-portal-feed/probe", {}),
        (r) => vpProbeNote(r as VpProbeResult),
      ),
    [run],
  );

  const queueUndelivered = useCallback(
    (includeFailed: boolean) =>
      run(
        "queue",
        () =>
          api.post<{ requeued: number; skipped?: string }>(
            "/api/scm/venture-portal-feed/queue-undelivered",
            { includeFailed },
          ),
        (r) => {
          const res = r as { requeued: number; skipped?: string };
          if (res.skipped === "feed_off") return { tone: "off", text: "The feed is off, so nothing was queued." };
          if (res.skipped === "not_configured") return { tone: "wait", text: "The address or the secret is still empty." };
          if (!res.requeued) return { tone: "good", text: "Nothing new to queue. Whatever is already waiting or parked stays as it is — the counts above say where things stand." };
          return { tone: "good", text: `${res.requeued} undelivered ${res.requeued === 1 ? "order" : "orders"} queued.` };
        },
      ),
    [run],
  );

  const sendNow = useCallback(
    (limit: number) =>
      run(
        "drain",
        () =>
          api.post<{ sent: number; failed: number; retried: number; outOfScope: number; skipped?: string }>(
            "/api/scm/venture-portal-feed/drain",
            { limit },
          ),
        (r) => {
          const res = r as { sent: number; failed: number; retried: number; outOfScope: number; skipped?: string };
          if (res.skipped === "feed_off") return { tone: "off", text: "The feed is off." };
          if (res.skipped === "not_configured") return { tone: "wait", text: "The address or the secret is still empty." };
          const bits = [
            `${res.sent} delivered`,
            res.failed ? `${res.failed} could not be` : null,
            res.retried ? `${res.retried} will be tried again` : null,
            res.outOfScope ? `${res.outOfScope} out of scope` : null,
          ].filter(Boolean);
          return { tone: res.failed ? "bad" : "good", text: bits.join(", ") };
        },
      ),
    [run],
  );

  const requeueRow = useCallback(
    (id: string, docNo: string) =>
      run(
        `row:${id}`,
        () => api.post(`/api/scm/venture-portal-feed/rows/${id}/requeue`, {}),
        () => ({ tone: "good", text: `${docNo} is queued again.` }),
      ),
    [run],
  );

  return {
    busy,
    note,
    setNote,
    revealedKey,
    keyCopied,
    saveConnection,
    generateKey,
    dismissKey,
    copyKey,
    saveScope,
    probe,
    queueUndelivered,
    sendNow,
    requeueRow,
  };
}
