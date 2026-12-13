// Confirm first, then do (先确认再做), for every write route in the catalog:
//
//   list_write_actions  what this person may do: the catalog, filtered by their gates and the switches.
//   propose_change      checks the switches, the person's gates, the daily limit and the body; reads the record
//                       "before" AS THE PERSON through the app's own GET; stores ONE pending row (10 minutes) and answers
//                       before -> after per field. It writes no business data.
//   confirm_action      normal tier: claims the row once, re-reads "before" (refuses if it changed), then makes ONE call
//                       through the app's own route, in-process, as the person (the route's own permission and company
//                       checks run again), and audits it. High tier: the first confirm only answers a phrase naming the
//                       action and target; the write runs on a second confirm that repeats the phrase exactly.
//   cancel_action       drops a proposal.
//
// Pure apart from the adapter (./types.ts), so the whole path is unit-tested with a stand-in app.
import { catalogCounts, checkBody, fillByPosition, fillPattern, parsePattern } from "./catalog";
import { beforeFingerprint, fieldChanges, type ChangeKind } from "./diff";
import { dailyLimitRefusal } from "./limits";
import { grantWritePermit } from "./permit";
import { claimPending, confirmedLastDay, getPending, insertPending, markPhraseShown, newConfirmationId, PROPOSAL_TTL_MS, recordOutcome, validConfirmationId } from "./store";
import type { CatalogEntry, WriteAdapter, WriteCaller, WritePerson } from "./types";

export type FlowAnswer = { ok: boolean; status: number; value: Record<string, unknown>; note: string; target: string };

export const HIGH_SWITCH = "mcp.write.high";
export const moduleSwitch = (module: string): string => `mcp.write.${module}`;

const answer = (ok: boolean, status: number, value: Record<string, unknown>, target = "", note = ""): FlowAnswer => ({ ok, status, value, note, target });
const refuse = (message: string, status = 403, target = "", note = ""): FlowAnswer => answer(false, status, { refused: message }, target, note || message.slice(0, 120));

export function entryById(ad: { catalog: readonly CatalogEntry[] }, id: string): CatalogEntry | null {
  return ad.catalog.find((e) => e.id === id) ?? null;
}

/** The switches an entry needs: its module's, and for the high tier also the high switch. */
export function switchesFor(e: CatalogEntry): string[] {
  return e.tier === "high" ? [moduleSwitch(e.module), HIGH_SWITCH] : [moduleSwitch(e.module)];
}

/** Why the switches stop this entry, naming the switch an admin must turn on; null when they allow it. */
export function switchRefusal(ad: Pick<WriteAdapter, "modules" | "systemName">, e: CatalogEntry, on: ReadonlySet<string>): string | null {
  const label = ad.modules[e.module] ?? e.module;
  if (!on.has(moduleSwitch(e.module))) {
    return `AI changes to ${label} are switched off. An admin can turn on "${label}" under AI write actions in ${ad.systemName} Settings > AI Connector (setting ${moduleSwitch(e.module)}).`;
  }
  if (e.tier === "high" && !on.has(HIGH_SWITCH)) {
    return `This is a high-risk change (money, deleting or cancelling, access, or sending outside). High-risk AI changes are switched off: an admin can turn on "High-risk changes" in ${ad.systemName} Settings > AI Connector (setting ${HIGH_SWITCH}).`;
  }
  return null;
}

function kindOf(e: CatalogEntry): ChangeKind {
  if (e.method === "DELETE") return "delete";
  if (e.method === "POST" && !e.read) return "create";
  return e.method === "POST" ? "action" : "update";
}

const ACTION_WORD = /^(cancel|void|reverse|reversal|archive|unarchive|approve|reject|refund|post|unpost|send|remind|reset|revoke|close|reopen|complete|start|skip|unskip|hold|confirm|transition|withdraw|submit|restore|merge|assign|clear|resolve|publish)$/i;

/** The phrase a high-tier write needs on the second confirm: "<VERB> <THING> <TARGET>", e.g. "DELETE SALES ORDER SO-2612-011". */
export function confirmPhrase(e: CatalogEntry, params: readonly string[]): string {
  const segs = parsePattern(e.path);
  const statics = segs.filter((s) => s.kind === "static").map((s) => (s as { text: string }).text);
  const last = segs[segs.length - 1];
  const lastWord = last.kind === "static" ? last.text.split("-")[0] : "";
  const verb = e.method === "DELETE" ? "DELETE" : ACTION_WORD.test(lastWord) ? lastWord : e.method === "POST" ? "CREATE" : "CHANGE";
  const firstParam = segs.findIndex((s) => s.kind === "param");
  const nounSeg = firstParam > 0 ? (segs[firstParam - 1] as { text?: string }).text ?? "" : statics.filter((t) => t !== "api" && t !== "scm").pop() ?? "";
  const noun = nounSeg.replace(/^mfg-/, "").replace(/-mfg$/, "").replace(/ies$/, "y").replace(/s$/, "").replace(/-/g, " ");
  const target = params[0] ?? "";
  return `${verb} ${noun} ${target}`.replace(/[^A-Za-z0-9 ._-]/g, "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, 80);
}

const norm = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().toUpperCase();

/** list_write_actions: the person's catalog, by module, or the counts and the wrappers when no module is given. */
export async function listWriteActions<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, moduleArg: unknown): Promise<FlowAnswer> {
  const keys = [HIGH_SWITCH, ...Object.keys(ad.modules).map(moduleSwitch)];
  const on = await ad.switchesOn(keys);
  const module = typeof moduleArg === "string" ? moduleArg.trim() : "";
  const offered = ad.catalog.filter((e) => e.tier !== "excluded");
  if (!module) {
    const counts = catalogCounts(offered).modules.map((m) => ({
      module: m.module,
      label: ad.modules[m.module] ?? m.module,
      switchedOn: on.has(moduleSwitch(m.module)),
      normal: m.normal,
      high: m.high,
      youMay: offered.filter((e) => e.module === m.module && ad.personMay(caller.person, e.gates)).length,
    }));
    return answer(true, 200, {
      highRiskSwitchedOn: on.has(HIGH_SWITCH),
      modules: counts,
      quickActions: ad.wrappers.map((w) => ({ tool: w.name, does: w.title, actionId: w.actionId })),
      tip: "Call list_write_actions {module} for that module's actions, then propose_change {action_id, target, changes}, or use a quick action tool. Nothing changes until the person says yes and you call confirm_action.",
    });
  }
  if (!(module in ad.modules)) return refuse(`No module "${module}". Call list_write_actions without a module for the list.`, 400, module);
  const actions = offered
    .filter((e) => e.module === module && ad.personMay(caller.person, e.gates))
    .map((e) => ({
      action_id: e.id,
      does: e.summary,
      route: `${e.method} ${e.path}`,
      tier: e.tier,
      target: parsePattern(e.path).flatMap((s) => (s.kind === "param" ? [s.name] : [])),
      fields: e.body.keys,
      ...(e.body.strict ? { onlyTheseFields: true } : {}),
      needs: e.permission,
      ...(switchRefusal(ad, e, on) ? { switchedOff: true } : {}),
    }));
  return answer(true, 200, {
    module,
    label: ad.modules[module],
    switchedOn: on.has(moduleSwitch(module)),
    highRiskSwitchedOn: on.has(HIGH_SWITCH),
    actions: actions.slice(0, 200),
    ...(actions.length > 200 ? { more: actions.length - 200 } : {}),
    note: "Only what your role may do is listed; the route itself checks again when a change runs.",
  }, module);
}

/** propose_change: everything is checked and the record read as the person; one pending row is stored. */
export async function proposeChange<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, args: { action_id?: unknown; target?: unknown; changes?: unknown }): Promise<FlowAnswer> {
  const actionId = String(args.action_id ?? "").trim();
  const e = entryById(ad, actionId);
  if (!e) return refuse(`No action "${actionId}". Use list_write_actions to find one.`, 400, actionId);
  const tgt = `${e.id}`;
  if (e.tier === "excluded") return refuse(`This action is never available through the AI connector: ${e.reason ?? "excluded"}.`, 403, tgt, "excluded");
  const on = await ad.switchesOn(switchesFor(e));
  const off = switchRefusal(ad, e, on);
  if (off) return refuse(off, 403, tgt, "switched off");
  if (!ad.personMay(caller.person, e.gates)) {
    return refuse(`Your role in ${ad.systemName} may not do this (it needs ${e.permission}). Ask your supervisor or management for the permission.`, 403, tgt, "no permission");
  }
  const limit = dailyLimitRefusal(e.tier, await confirmedLastDay(ad.db, caller.person.id, ad.now()), ad.systemName);
  if (limit) return refuse(limit, 429, tgt, "daily limit");
  const filled = fillPattern(e.path, args.target);
  if (!filled.ok) return refuse(filled.error, 400, tgt);
  const checked = checkBody(e, args.changes);
  if (!checked.ok) return refuse(checked.error, 400, tgt);
  const kind = kindOf(e);
  let before: unknown = null;
  if (e.read) {
    const readPath = fillByPosition(e.read, filled.params);
    const r = readPath ? await ad.readAs(caller.person, readPath) : null;
    if (r && !r.ok) {
      const why = r.status === 404 ? "was not found, or is not in your company" : r.status === 401 || r.status === 403 ? "is not open to your role" : `could not be read (${r.message})`;
      return refuse(`That record ${why} in ${ad.systemName}, so nothing was proposed.`, r.status === 404 ? 404 : 403, `${tgt} ${filled.path}`);
    }
    before = r?.ok ? r.value : null;
  }
  const body = checked.body;
  const bodyText = body === null ? null : JSON.stringify(body);
  const changes = fieldChanges(kind, before, body);
  const phrase = e.tier === "high" ? confirmPhrase(e, filled.params) : null;
  const id = newConfirmationId();
  const beforeText = before === null ? null : JSON.stringify(before).slice(0, 20_000);
  await insertPending(
    ad.db,
    { id, userId: caller.person.id, tokenId: caller.tokenId, clientId: caller.clientId, actionId: e.id, tier: e.tier, method: e.method, path: filled.path, body: bodyText, before: beforeText, beforeHash: await beforeFingerprint(before, body), summary: e.summary, phrase },
    ad.now(),
  );
  return answer(true, 200, {
    proposal: e.summary,
    action_id: e.id,
    route: `${e.method} ${filled.path}`,
    target: filled.params,
    kind,
    tier: e.tier,
    changes,
    ...(e.read ? {} : { beforeNote: "This record has no read route, so its current values cannot be shown." }),
    confirmationId: id,
    expiresInMinutes: PROPOSAL_TTL_MS / 60_000,
    next:
      e.tier === "high"
        ? "Nothing has changed. Show this to the person. If they say yes, call confirm_action {confirmationId}: it answers a phrase; the person must type that phrase and you call confirm_action again with second_confirmation = the phrase."
        : "Nothing has changed. Show this to the person and call confirm_action {confirmationId} only after they say yes.",
  }, `${tgt} ${filled.path}`);
}

/** confirm_action: the one write, as the person, after their yes (and, high tier, their phrase). */
export async function confirmAction<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, args: { confirmationId?: unknown; second_confirmation?: unknown }): Promise<FlowAnswer> {
  const cid = args.confirmationId;
  if (!validConfirmationId(cid)) return refuse("Give the confirmationId that propose_change returned.", 400);
  const row = await getPending(ad.db, cid, caller.person.id);
  if (!row) return refuse("No such proposal for you. Propose the change again.", 404, cid);
  const tgt = `${row.actionId} ${row.path}`;
  if (row.usedAt) return refuse(row.outcome === "cancelled" ? "That proposal was cancelled." : "That proposal was already confirmed or used. Propose the change again if needed.", 409, tgt, "already used");
  const now = ad.now();
  if (row.expiresAt <= new Date(now).toISOString()) return refuse("That proposal has lapsed (10 minutes). Propose the change again.", 410, tgt, "lapsed");
  const e = entryById(ad, row.actionId);
  if (!e || e.tier === "excluded") return refuse("This action is no longer available through the AI connector.", 403, tgt);
  const off = switchRefusal(ad, e, await ad.switchesOn(switchesFor(e)));
  if (off) return refuse(off, 403, tgt, "switched off");
  const limit = dailyLimitRefusal(e.tier, await confirmedLastDay(ad.db, caller.person.id, now), ad.systemName);
  if (limit) return refuse(limit, 429, tgt, "daily limit");

  if (e.tier === "high") {
    const phrase = row.phrase ?? confirmPhrase(e, []);
    if (!row.phraseShownAt || args.second_confirmation === undefined || args.second_confirmation === null || args.second_confirmation === "") {
      await markPhraseShown(ad.db, row.id, now);
      return answer(true, 200, {
        secondConfirmationNeeded: true,
        phrase,
        confirmationId: row.id,
        next: `Nothing has changed yet. This is a high-risk change. Ask the person to type exactly: ${phrase} . Then call confirm_action {confirmationId, second_confirmation: <what they typed>}.`,
      }, tgt, "second confirmation asked");
    }
    if (norm(args.second_confirmation) !== norm(phrase)) {
      return refuse(`The confirmation phrase does not match. Nothing was changed. The person must type exactly: ${phrase}`, 400, tgt, "wrong phrase");
    }
  }

  if (!(await claimPending(ad.db, row.id, caller.person.id, now, "running"))) {
    return refuse("That proposal was already confirmed, cancelled or has lapsed. Propose the change again.", 409, tgt, "claim lost");
  }
  const params = decodeParams(row.path, e.path);
  const readPath = e.read ? fillByPosition(e.read, params) : null;
  const body = row.body ? (JSON.parse(row.body) as Record<string, unknown>) : null;
  if (readPath) {
    const r = await ad.readAs(caller.person, readPath);
    const nowHash = r.ok ? await beforeFingerprint(r.value, body) : `unreadable:${r.status}`;
    if (nowHash !== row.beforeHash) {
      await recordOutcome(ad.db, row.id, "stale", null, "before changed since the proposal");
      return refuse("The record changed since this was proposed (someone else edited it, or it was removed). Nothing was changed. Read it again and propose the change again.", 409, tgt, "stale");
    }
  }

  const permitId = await grantWritePermit({ userId: caller.person.id, method: row.method, path: row.path, body: row.body }, ad.now());
  const res = await ad.invoke(caller.person, { method: row.method, path: row.path, body: row.body, permitId });
  const ok = res.status >= 200 && res.status < 300;
  // The full error is kept on the proposal row (server side); a 5xx reaches the AI app only as generic text.
  await recordOutcome(ad.db, row.id, "done", res.status, ok ? null : errorText(res.value));
  if (res.status >= 500) console.error(`[mcp write] ${row.actionId} ${res.status}:`, errorText(res.value));
  let after: unknown = e.method === "DELETE" && ok ? "deleted" : null;
  if (ok && readPath && e.method !== "DELETE") {
    const r = await ad.readAs(caller.person, readPath);
    after = r.ok ? r.value : null;
  }
  const before = row.before ? safeJson(row.before) : null;
  await ad.audit({
    via: "ai_connector",
    personId: caller.person.id,
    personEmail: caller.person.email,
    actionId: e.id,
    confirmationId: row.id,
    module: e.module,
    tier: e.tier,
    method: row.method,
    path: row.path,
    summary: e.summary,
    before,
    after: after ?? (ok ? res.value : null),
    changes: body,
    status: res.status,
    ok,
  });
  if (!ok) {
    const why = res.status >= 500 ? "something went wrong on the server (nothing was changed by this call; the details are logged)" : errorText(res.value);
    return answer(false, res.status, { refused: `${ad.systemName} did not make the change: ${why}`, status: res.status, confirmationId: row.id }, tgt, `route ${res.status}`);
  }
  return answer(true, res.status, {
    done: e.summary,
    route: `${row.method} ${row.path}`,
    status: res.status,
    result: clip(res.value),
    ...(after !== null && after !== "deleted" ? { after: clip(after) } : e.method === "DELETE" ? { after: "deleted" } : {}),
    confirmationId: row.id,
  }, tgt);
}

/** cancel_action: the proposal can no longer be confirmed. */
export async function cancelAction<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, args: { confirmationId?: unknown }): Promise<FlowAnswer> {
  const cid = args.confirmationId;
  if (!validConfirmationId(cid)) return refuse("Give the confirmationId to cancel.", 400);
  const ok = await claimPending(ad.db, cid, caller.person.id, ad.now(), "cancelled");
  return ok ? answer(true, 200, { cancelled: true, confirmationId: cid }, cid) : refuse("No open proposal with that id for you.", 404, cid);
}

function decodeParams(path: string, pattern: string): string[] {
  const segs = parsePattern(pattern);
  const parts = path.split("/").filter(Boolean);
  return segs.flatMap((s, i) => (s.kind === "param" ? [decodeURIComponent(parts[i] ?? "")] : []));
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

function errorText(v: unknown): string {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const m = o.message ?? o.error ?? o.reason;
    if (typeof m === "string") return m.slice(0, 300);
  }
  return typeof v === "string" ? v.slice(0, 300) : "the change was refused";
}

function clip(v: unknown): unknown {
  const t = JSON.stringify(v ?? null);
  return t.length > 8000 ? `${t.slice(0, 8000)}… (cut)` : v;
}
