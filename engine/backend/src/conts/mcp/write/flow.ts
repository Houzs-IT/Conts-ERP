// Confirm first, then do (先确认再做), for every write route in the catalog:
//
//   list_write_actions  what this person may do: the catalog, filtered by their gates and the switches.
//   propose_change      checks the switches, the person's gates, the daily limit and the body; reads the record
//                       "before" AS THE PERSON through the app's own GET; stores ONE pending row (10 minutes) and answers
//                       before -> after per field, every value in full (a value too large to show is refused, never
//                       cut). It writes no business data.
//   confirm_action      normal tier: claims the row once, takes one of today's places, re-reads "before" (refuses if it
//                       changed), then makes ONE call through the app's own route, in-process, as the person (the
//                       route's own permission and company checks run again), and audits it.
//                       High tier (security review round 2, item A): NEVER completed from the chat. confirm_action only
//                       moves the proposal to "awaiting approval" (24 hours) and says where to approve it; nothing is
//                       written and no code, phrase or link reaches the AI app.
//   cancel_action       drops a proposal.
//
// In the app (the person's own signed-in session, never the connector token): listAwaitingApprovals shows each waiting
// change in full; approveInApp (the proposer only) claims it once and runs the same checked write; rejectInApp drops it.
//
// Pure apart from the adapter (./types.ts), so the whole path is unit-tested with a stand-in app.
import { catalogCounts, checkBody, fillByPosition, fillPattern, parsePattern } from "./catalog";
import { beforeFingerprint, fieldChanges, type ChangeKind, type FieldChange } from "./diff";
import { NO_DELETE_REASON, isDeleteAction, isDeleteRoute, keepLinesRefusal } from "./classify";
import { DAILY_WRITE_LIMIT, dailyLimitRefusal } from "./limits";
import { grantWritePermit } from "./permit";
import {
  APPROVAL_TTL_MS,
  cancelPending,
  claimPending,
  decideAwaiting,
  getOwnPending,
  getPending,
  insertPending,
  listAwaiting,
  markAwaiting,
  newConfirmationId,
  PROPOSAL_TTL_MS,
  recordOutcome,
  releaseDailyPlace,
  reserveDailyPlace,
  unclaim,
  usedToday,
  validConfirmationId,
  type PendingRow,
} from "./store";
import type { CatalogEntry, ReadResult, WriteAdapter, WriteCaller, WritePerson } from "./types";

export type FlowAnswer = { ok: boolean; status: number; value: Record<string, unknown>; note: string; target: string };

/** The main switch "Allow AI actions" (owner, 14 Dec 2026: one AI Connector page for every system). While it is off
 *  the AI can only look things up, whatever the module switches say. Default off. */
export const MAIN_SWITCH = "mcp.write.enabled";
export const HIGH_SWITCH = "mcp.write.high";
export const moduleSwitch = (module: string): string => `mcp.write.${module}`;

const answer = (ok: boolean, status: number, value: Record<string, unknown>, target = "", note = ""): FlowAnswer => ({ ok, status, value, note, target });
const refuse = (message: string, status = 403, target = "", note = ""): FlowAnswer => answer(false, status, { refused: message }, target, note || message.slice(0, 120));

/**
 * Whether an entry is offered at all. Excluded never; a high-tier entry only with a read route (independent review of
 * 8cbe2dde, item 4): without one there is no "before" for the approval screen and no stale check, so it is not offered.
 */
export const offered = (e: CatalogEntry): boolean =>
  e.tier !== "excluded" && !(e.tier === "high" && !e.read && !e.create) &&
  // No delete, ever (owner rule, 15 Dec 2026), whatever the catalog data says.
  !isDeleteRoute(e.method, e.path) && !(e.deletesRows && !e.deletesRows.allowed);
export const NO_READ_HIGH = "This high-risk action has no route that reads the record first, so its current values cannot be shown for approval or checked for changes. It is not offered through the AI connector; make it in the app directly.";

export function entryById(ad: { catalog: readonly CatalogEntry[] }, id: string): CatalogEntry | null {
  return ad.catalog.find((e) => e.id === id) ?? null;
}

/** The switches an entry needs: the main one and its module's, and for the high tier also the high switch. */
export function switchesFor(e: CatalogEntry): string[] {
  return e.tier === "high" ? [MAIN_SWITCH, moduleSwitch(e.module), HIGH_SWITCH] : [MAIN_SWITCH, moduleSwitch(e.module)];
}

/** Why the switches stop this entry, naming the switch an admin must turn on; null when they allow it. */
export function switchRefusal(ad: Pick<WriteAdapter, "modules" | "systemName">, e: CatalogEntry, on: ReadonlySet<string>): string | null {
  const label = ad.modules[e.module] ?? e.module;
  if (!on.has(MAIN_SWITCH)) {
    return `AI actions are switched off, so the AI can only look things up. An admin can turn on "Allow AI actions" in ${ad.systemName} Settings > AI Connector (setting ${MAIN_SWITCH}).`;
  }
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
  if (e.create || (e.method === "POST" && !e.read)) return "create";
  return e.method === "POST" ? "action" : "update";
}

/** list_write_actions: the person's catalog, by module, or the counts and the wrappers when no module is given. */
export async function listWriteActions<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, moduleArg: unknown): Promise<FlowAnswer> {
  const keys = [MAIN_SWITCH, HIGH_SWITCH, ...Object.keys(ad.modules).map(moduleSwitch)];
  const on = await ad.switchesOn(keys);
  const module = typeof moduleArg === "string" ? moduleArg.trim() : "";
  const offeredList = ad.catalog.filter(offered);
  if (!module) {
    const counts = catalogCounts(offeredList).modules.map((m) => ({
      module: m.module,
      label: ad.modules[m.module] ?? m.module,
      switchedOn: on.has(moduleSwitch(m.module)),
      normal: m.normal,
      high: m.high,
      youMay: offeredList.filter((e) => e.module === m.module && ad.personMay(caller.person, e.gates)).length,
    }));
    return answer(true, 200, {
      actionsAllowed: on.has(MAIN_SWITCH),
      highRiskSwitchedOn: on.has(HIGH_SWITCH),
      modules: counts,
      quickActions: ad.wrappers.map((w) => ({ tool: w.name, does: w.title, actionId: w.actionId })),
      tip: "Call list_write_actions {module} for that module's actions, then propose_change {action_id, target, changes}, or use a quick action tool. Nothing changes until the person says yes and you call confirm_action.",
    });
  }
  if (!(module in ad.modules)) return refuse(`No module "${module}". Call list_write_actions without a module for the list.`, 400, module);
  const actions = offeredList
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
    actionsAllowed: on.has(MAIN_SWITCH),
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
  if (!offered(e)) return refuse(NO_READ_HIGH, 403, tgt, "high without read");
  const on = await ad.switchesOn(switchesFor(e));
  const off = switchRefusal(ad, e, on);
  if (off) return refuse(off, 403, tgt, "switched off");
  if (!ad.personMay(caller.person, e.gates)) {
    return refuse(`Your role in ${ad.systemName} may not do this (it needs ${e.permission}). Ask your supervisor or management for the permission.`, 403, tgt, "no permission");
  }
  const limit = dailyLimitRefusal(e.tier, await usedToday(ad.db, caller.person.id, ad.now()), ad.systemName);
  if (limit) return refuse(limit, 429, tgt, "daily limit");
  const filled = fillPattern(e.path, args.target);
  if (!filled.ok) return refuse(filled.error, 400, tgt);
  if (isDeleteRoute(e.method, filled.path) || isDeleteAction(args.changes)) return refuse(`This action is never available through the AI connector: ${NO_DELETE_REASON}.`, 403, tgt, "delete");
  const checked = checkBody(e, args.changes);
  if (!checked.ok) return refuse(checked.error, 400, tgt);
  const risky = e.tier === "normal" && ad.normalBodyRefusal ? ad.normalBodyRefusal(e, checked.body) : null;
  if (risky) return refuse(risky, 403, tgt, "normal body limit");
  const field = ad.bodyRefusal ? ad.bodyRefusal(e, checked.body) : null;
  if (field) return refuse(field, 403, tgt, "body field refused");
  const kind = kindOf(e);
  let before: unknown = null;
  if (e.read) {
    const r = await readRecord(ad, caller.person, e, filled.params, checked.body);
    if (r && !r.ok) {
      const why = r.status === 404 ? "was not found, or is not in your company" : r.status === 401 || r.status === 403 ? "is not open to your role" : `could not be read (${r.message})`;
      return refuse(`That record ${why} in ${ad.systemName}, so nothing was proposed.`, r.status === 404 ? 404 : 403, `${tgt} ${filled.path}`);
    }
    before = r?.ok ? r.value : null;
  }
  // No delete, ever: a whole-record edit keeps every line the record has now (and only in the state it is allowed in).
  const lines = keepLinesRefusal(e, checked.body, before);
  if (lines) return refuse(`Not done: ${lines}. Make this change in ${ad.systemName} directly.`, 403, `${tgt} ${filled.path}`, "drops a line");
  const body = checked.body;
  const bodyText = body === null ? null : JSON.stringify(body);
  const changes = fieldChanges(kind, before, body);
  // Security review round 2, item B: every value is shown in full, here and on the in-app approval screen; one too
  // large or not readable as text is refused, never cut.
  const unshowable = unshowableValue(changes);
  if (unshowable) return refuse(unshowable, 400, `${tgt} ${filled.path}`, "value too large");
  const id = newConfirmationId();
  const beforeText = before === null ? null : JSON.stringify(before);
  if (beforeText && beforeText.length > MAX_STORED_BEFORE) {
    return refuse(`That record is too large to keep a full "before" copy of (${Math.round(beforeText.length / 1024)} KB), so nothing was proposed. Make this change in ${ad.systemName} directly.`, 400, `${tgt} ${filled.path}`, "record too large");
  }
  await insertPending(
    ad.db,
    { id, userId: caller.person.id, tokenId: caller.tokenId, clientId: caller.clientId, appName: caller.appName ?? null, actionId: e.id, tier: e.tier, method: e.method, path: filled.path, body: bodyText, before: beforeText, beforeHash: await beforeFingerprint(before, body), summary: e.summary },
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
        ? `Nothing has changed. This is a high-risk change: it is never made from the chat. Show this to the person; if they want it, call confirm_action {confirmationId} to send it for their approval, then they approve it themselves in ${ad.approvalPlace}.`
        : "Nothing has changed. Show this to the person and call confirm_action {confirmationId} only after they say yes.",
  }, `${tgt} ${filled.path}`);
}

/** The one item of a list whose `field` equals `want`, looked for in the list itself or in a list one or two levels
 *  down ({ rows: [...] }, { data: { items: [...] } }). Not found, or found more than once: why not. */
export function pickFromList(value: unknown, field: string, want: string, inKey?: string): { ok: true; value: unknown } | { ok: false; why: string } {
  if (inKey) {
    const o = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    const d = o.data && typeof o.data === "object" && !Array.isArray(o.data) ? (o.data as Record<string, unknown>) : {};
    const list = Array.isArray(o[inKey]) ? o[inKey] : d[inKey];
    if (!Array.isArray(list)) return { ok: false, why: "not_found" };
    value = list;
  }
  const lists: unknown[][] = [];
  const collect = (v: unknown, depth: number) => {
    if (Array.isArray(v)) {
      lists.push(v);
      return;
    }
    if (depth < 2 && v && typeof v === "object") for (const x of Object.values(v as Record<string, unknown>)) collect(x, depth + 1);
  };
  collect(value, 0);
  const hits = lists.flat().filter((x) => x && typeof x === "object" && !Array.isArray(x) && (x as Record<string, unknown>)[field] !== undefined && (x as Record<string, unknown>)[field] !== null && String((x as Record<string, unknown>)[field]) === want);
  if (hits.length === 1) return { ok: true, value: hits[0] };
  return { ok: false, why: hits.length ? "more than one record matches" : "not_found" };
}

/** The record "before" (and after), as the person: the entry's read route filled with the write's parameters, and,
 *  for a list read, the one item it names (readPick). Null when the entry has no read route. */
export async function readRecord<P extends WritePerson>(ad: WriteAdapter<P>, person: P, e: CatalogEntry, params: readonly string[], body?: Readonly<Record<string, unknown>> | null): Promise<ReadResult | null> {
  if (!e.read) return null;
  const path = fillByPosition(e.read, params);
  if (!path) return { ok: false, status: 400, message: "the read route could not be filled" };
  let query: Record<string, string> | undefined;
  for (const [q, key] of Object.entries(e.readQuery ?? {})) {
    const v = body?.[key];
    if (typeof v !== "string" && typeof v !== "number") return { ok: false, status: 400, message: `${key} must be sent: it names the record to read` };
    query = { ...query, [q]: String(v) };
  }
  const r = await ad.readAs(person, path, query);
  if (!r.ok || !e.readPick) return r;
  const want = params.at(e.readPick.param ?? -1);
  if (want === undefined) return { ok: false, status: 400, message: "no record named" };
  const hit = pickFromList(r.value, e.readPick.field, want, e.readPick.in);
  return hit.ok ? { ok: true, status: 200, value: hit.value } : { ok: false, status: hit.why === "not_found" ? 404 : 409, message: hit.why };
}

/** confirm_action: normal tier, the one write as the person after their yes; high tier, sent for in-app approval. */
export async function confirmAction<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, args: { confirmationId?: unknown }): Promise<FlowAnswer> {
  const cid = args.confirmationId;
  if (!validConfirmationId(cid)) return refuse("Give the confirmationId that propose_change returned.", 400);
  const row = await getPending(ad.db, cid, caller.person.id, caller.tokenId);
  if (!row) return refuse("No such proposal for you in this connection. Propose the change again.", 404, cid);
  const tgt = `${row.actionId} ${row.path}`;
  if (row.outcome === "awaiting" && !row.usedAt) {
    return answer(true, 202, { awaitingApproval: true, confirmationId: row.id, nothingChangedYet: true, next: approvalNext(ad) }, tgt, "awaiting approval");
  }
  if (row.usedAt) return refuse(row.outcome === "cancelled" ? "That proposal was cancelled." : "That proposal was already confirmed or used. Propose the change again if needed.", 409, tgt, "already used");
  const now = ad.now();
  if (row.expiresAt <= new Date(now).toISOString()) return refuse("That proposal has lapsed (10 minutes). Propose the change again.", 410, tgt, "lapsed");
  const e = entryById(ad, row.actionId);
  if (!e || !offered(e)) return refuse("This action is no longer available through the AI connector.", 403, tgt);
  const off = switchRefusal(ad, e, await ad.switchesOn(switchesFor(e)));
  if (off) return refuse(off, 403, tgt, "switched off");

  if (e.tier === "high" || row.tier === "high") {
    if (!(await markAwaiting(ad.db, row.id, caller.person.id, caller.tokenId, now))) {
      return refuse("That proposal was already confirmed, cancelled or has lapsed. Propose the change again.", 409, tgt, "claim lost");
    }
    await auditEvent(ad, caller.person, row, e, "awaiting_approval", `sent for in-app approval from ${row.appName ?? "the AI app"}`);
    return answer(true, 202, {
      awaitingApproval: true,
      confirmationId: row.id,
      nothingChangedYet: true,
      expiresInHours: APPROVAL_TTL_MS / 3600_000,
      next: approvalNext(ad),
    }, tgt, "sent for approval");
  }

  if (!(await claimPending(ad.db, row.id, caller.person.id, caller.tokenId, now, "running"))) {
    return refuse("That proposal was already confirmed, cancelled or has lapsed. Propose the change again.", 409, tgt, "claim lost");
  }
  return runClaimed(ad, caller.person, row, e, null);
}

const approvalNext = (ad: Pick<WriteAdapter, "approvalPlace">): string =>
  `Nothing has changed yet. This is a high-risk change, so it is never made from the chat: the person approves it themselves in ${ad.approvalPlace} (Approve or Reject), within 24 hours. Tell them exactly that. You cannot approve it.`;

/** The claimed write: today's place, the stale check, the permitted call as the person, the audit. */
async function runClaimed<P extends WritePerson>(ad: WriteAdapter<P>, person: P, row: PendingRow, e: CatalogEntry, approvedInApp: { at: string } | null): Promise<FlowAnswer> {
  const tgt = `${row.actionId} ${row.path}`;
  const now = ad.now();
  const tier = row.tier === "high" ? "high" : "normal";
  if (!(await reserveDailyPlace(ad.db, person.id, tier, DAILY_WRITE_LIMIT[tier], now))) {
    await unclaim(ad.db, row.id, approvedInApp ? "awaiting" : null);
    return refuse(dailyLimitRefusal(tier, { normal: DAILY_WRITE_LIMIT.normal, high: DAILY_WRITE_LIMIT.high }, ad.systemName) ?? "Daily limit reached.", 429, tgt, "daily limit");
  }
  const params = decodeParams(row.path, e.path);
  const readPath = e.read ? fillByPosition(e.read, params) : null;
  const body = row.body ? (JSON.parse(row.body) as Record<string, unknown>) : null;
  const readNow = () => readRecord(ad, person, e, params, body) as Promise<ReadResult>;
  let fresh: unknown = null;
  if (readPath) {
    const r = await readNow();
    fresh = r.ok ? r.value : null;
    const nowHash = r.ok ? await beforeFingerprint(r.value, body) : `unreadable:${r.status}`;
    if (nowHash !== row.beforeHash) {
      await recordOutcome(ad.db, row.id, "stale", null, "before changed since the proposal");
      await releaseDailyPlace(ad.db, person.id, tier, now);
      await auditEvent(ad, person, row, e, "stale", "not run: the record changed since the proposal");
      return refuse("The record changed since this was proposed (someone else edited it, or it was removed). Nothing was changed. Read it again and propose the change again.", 409, tgt, "stale");
    }
  }
  /* No delete, ever, checked again on the record as it is now (review of #1768): the fingerprint covers only what the
     body touches, so a journal posted, or a line added, while the proposal waited for approval is seen here. */
  if (e.keepLines?.length || e.deleteOnlyWhen) {
    const lines = readPath ? keepLinesRefusal(e, body, fresh) : "the record cannot be read to check that no line is dropped";
    if (lines) {
      await recordOutcome(ad.db, row.id, "stale", null, `drops a line: ${lines}`);
      await releaseDailyPlace(ad.db, person.id, tier, now);
      await auditEvent(ad, person, row, e, "stale", `not run: ${lines}`);
      return refuse(`Not done: ${lines}. Nothing was changed. Make this change in ${ad.systemName} directly.`, 409, tgt, "drops a line");
    }
  }

  const permitId = await grantWritePermit({ userId: person.id, method: row.method, path: row.path, body: row.body }, ad.now());
  const res = await ad.invoke(person, { method: row.method, path: row.path, body: row.body, permitId });
  const ok = res.status >= 200 && res.status < 300;
  // The full error is kept on the proposal row (server side); a 5xx reaches the AI app only as generic text.
  await recordOutcome(ad.db, row.id, "done", res.status, ok ? null : errorText(res.value));
  if (res.status >= 500) console.error(`[mcp write] ${row.actionId} ${res.status}:`, errorText(res.value));
  let after: unknown = e.method === "DELETE" && ok ? "deleted" : null;
  if (ok && readPath && e.method !== "DELETE") {
    const r = await readNow();
    after = r.ok ? r.value : null;
  }
  const before = row.before ? safeJson(row.before) : null;
  await ad.audit({
    via: "ai_connector",
    event: "write",
    personId: person.id,
    personEmail: person.email,
    actionId: e.id,
    confirmationId: row.id,
    module: e.module,
    tier: e.tier,
    method: row.method,
    path: row.path,
    summary: approvedInApp ? `${e.summary} (approved in the app)` : e.summary,
    before,
    after: after ?? (ok ? res.value : null),
    changes: body,
    status: res.status,
    ok,
    appName: row.appName,
    approvedInAppAt: approvedInApp?.at ?? null,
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

/** An audit row for a step that is not the write itself (sent for approval, approved, rejected, stale). Never throws. */
async function auditEvent<P extends WritePerson>(ad: WriteAdapter<P>, person: P, row: PendingRow, e: CatalogEntry | null, event: "awaiting_approval" | "approved" | "rejected" | "stale", what: string): Promise<void> {
  await ad.audit({
    via: "ai_connector",
    event,
    personId: person.id,
    personEmail: person.email,
    actionId: row.actionId,
    confirmationId: row.id,
    module: e?.module ?? "",
    tier: row.tier,
    method: row.method,
    path: row.path,
    summary: `${row.summary}: ${what}`,
    before: row.before ? safeJson(row.before) : null,
    after: null,
    changes: row.body ? safeJson(row.body) : null,
    status: 0,
    ok: event !== "stale",
    appName: row.appName,
    approvedInAppAt: null,
  });
}

/** cancel_action: the proposal (proposed, or waiting for approval) can no longer be confirmed or approved. */
export async function cancelAction<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, args: { confirmationId?: unknown }): Promise<FlowAnswer> {
  const cid = args.confirmationId;
  if (!validConfirmationId(cid)) return refuse("Give the confirmationId to cancel.", 400);
  const ok = await cancelPending(ad.db, cid, caller.person.id, caller.tokenId, ad.now());
  return ok ? answer(true, 200, { cancelled: true, confirmationId: cid }, cid) : refuse("No open proposal with that id for you in this connection.", 404, cid);
}

/** One waiting change as the in-app approval screen shows it: every value in full. */
export interface AwaitingView {
  id: string;
  action: string;
  actionId: string;
  route: string;
  target: string[];
  changes: FieldChange[];
  proposedVia: string;
  proposedAt: string;
  expiresAt: string;
  expired: boolean;
}

/** In app: the person's high-tier changes waiting for their Approve (expired ones of the last 7 days shown as expired). */
export async function listAwaitingApprovals<P extends WritePerson>(ad: WriteAdapter<P>, person: P): Promise<AwaitingView[]> {
  const now = ad.now();
  const rows = await listAwaiting(ad.db, person.id, new Date(now - 7 * 24 * 3600_000).toISOString());
  return rows.map((row) => {
    const e = entryById(ad, row.actionId);
    const kind = e ? kindOf(e) : "action";
    const body = row.body ? (safeJson(row.body) as Record<string, unknown> | null) : null;
    return {
      id: row.id,
      action: row.summary,
      actionId: row.actionId,
      route: `${row.method} ${row.path}`,
      target: e ? decodeParams(row.path, e.path) : [],
      changes: fieldChanges(kind, row.before ? safeJson(row.before) : null, body && typeof body === "object" ? body : null),
      proposedVia: row.appName ?? "an AI app",
      proposedAt: row.createdAt,
      expiresAt: row.expiresAt,
      expired: row.expiresAt <= new Date(now).toISOString(),
    };
  });
}

/** In app: the proposer's Approve. Claimed once (a second click finds it taken), then the same checked write. */
export async function approveInApp<P extends WritePerson>(ad: WriteAdapter<P>, person: P, id: unknown): Promise<FlowAnswer> {
  if (!validConfirmationId(id)) return refuse("Not a valid approval id.", 400);
  const row = await getOwnPending(ad.db, id, person.id);
  // Another person's proposal reads as not found: only the person who proposed it may approve it.
  if (!row) return refuse("No change of yours is waiting with that id.", 404, id);
  const tgt = `${row.actionId} ${row.path}`;
  if (row.usedAt) return refuse("This change was already approved, rejected or cancelled.", 409, tgt, "already decided");
  if (row.outcome !== "awaiting") return refuse("That change has not been sent for approval from the AI app.", 404, tgt);
  const now = ad.now();
  if (row.expiresAt <= new Date(now).toISOString()) return refuse("This change has expired (24 hours) and will not run. Ask the AI app to propose it again if it is still needed.", 410, tgt, "expired");
  const e = entryById(ad, row.actionId);
  if (!e || !offered(e)) return refuse("This action is no longer available through the AI connector.", 403, tgt);
  const off = switchRefusal(ad, e, await ad.switchesOn(switchesFor(e)));
  if (off) return refuse(off, 403, tgt, "switched off");
  if (!(await decideAwaiting(ad.db, row.id, person.id, now, "running"))) return refuse("This change was already approved, rejected or has expired.", 409, tgt, "claim lost");
  const at = new Date(now).toISOString();
  await auditEvent(ad, person, row, e, "approved", `approved in the app by ${person.name}`);
  return runClaimed(ad, person, row, e, { at });
}

/** In app: the proposer's Reject. Nothing runs. */
export async function rejectInApp<P extends WritePerson>(ad: WriteAdapter<P>, person: P, id: unknown): Promise<FlowAnswer> {
  if (!validConfirmationId(id)) return refuse("Not a valid approval id.", 400);
  const row = await getOwnPending(ad.db, id, person.id);
  if (!row || row.outcome !== "awaiting") return refuse("No change of yours is waiting with that id.", 404, id);
  if (!(await decideAwaiting(ad.db, row.id, person.id, ad.now(), "rejected"))) return refuse("This change was already approved, rejected or has expired.", 409, `${row.actionId} ${row.path}`, "claim lost");
  await auditEvent(ad, person, row, entryById(ad, row.actionId), "rejected", `rejected in the app by ${person.name}`);
  return answer(true, 200, { rejected: true, id: row.id }, `${row.actionId} ${row.path}`);
}

/** The largest value a proposal shows (item B): longer ones are refused rather than cut. */
export const MAX_VALUE_CHARS = 4000;
const MAX_STORED_BEFORE = 200_000;

function unshowableValue(changes: readonly FieldChange[]): string | null {
  for (const c of changes) {
    for (const [side, v] of [["new", c.after], ["current", c.before]] as const) {
      const t = typeof v === "string" ? v : JSON.stringify(v ?? null);
      if (/^data:[^,]{0,100};base64,/i.test(t) || /[\u0000-\u0008\u000e-\u001f]/.test(t)) {
        return `The ${side} value of "${c.field}" is binary data, which cannot be shown for approval, so nothing was proposed. Make this change in the app directly.`;
      }
      if (t.length > MAX_VALUE_CHARS) {
        return `The ${side} value of "${c.field}" is ${t.length} characters, more than the ${MAX_VALUE_CHARS} a proposal shows in full, so nothing was proposed. Make this change in the app directly.`;
      }
    }
  }
  return null;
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
