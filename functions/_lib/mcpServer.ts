/**
 * The AI Connector (a remote MCP server), owner 25 Nov 2026: staff ask Claude or ChatGPT about the ERP with their own
 * login. Endpoints (functions/api/mcp, functions/.well-known, functions/api/ai-connector):
 *
 *   POST /api/mcp                    MCP Streamable HTTP, stateless JSON-RPC, Bearer ctmcp_...
 *   POST /api/mcp/oauth/register     OAuth dynamic client registration (public clients)
 *   GET  /api/mcp/oauth/authorize    -> the SPA's /ai-connect "Allow?" screen (api/ai-connector/consent)
 *   POST /api/mcp/oauth/token        authorization_code (PKCE S256) and refresh_token (rotating)
 *   GET  /.well-known/oauth-*        discovery, at the site root
 *
 * Actions (owner, 26 Nov 2026, "confirm first, then do"): propose_meeting / propose_email prepare a booking or an email
 * and return a summary; confirm_action, after the person said yes, does it once through the ERP's own Meetings and Mail
 * Center endpoints as the person. Everything else is read-only. See mcpActions.ts / mcpActionTools.ts for the fence.
 *
 * Reads are the person's OWN access by construction: a tool call re-enters the API in-process as a GET carrying
 * the person's token and this isolate's secret (mcpDispatch.ts). The session middleware accepts a connector token only
 * that way and only for GET/HEAD, turns it into that person's session, and every handler then checks as usual.
 *
 * Quick answers (business_summary, reservations_summary, today_summary; functions/_lib/mcpQuick.ts) answer the commonest
 * questions in one call of a few hundred characters, from the same endpoints the Dashboard and Reservations list read,
 * through the same readValue as erp_get. search + fetch are the pair ChatGPT requires.
 *
 * Round 3 (owner, 26 Nov 2026; mcpMoreTools.ts): occupancy_summary, arrears_summary, owner_statement_summary,
 * attendance_today, daily_brief (+ the daily-brief prompt) and export_excel (.xlsx through the get_pdf signed link).
 * Round 4 (owner, 26 Nov 2026; mcpConts4Tools.ts, pure shaping in mcpConts4.ts): unit_overview, leases_expiring,
 * revenue_summary, housekeeping_today, booking_pace, channel_mix, cancellations_summary, reviews_summary,
 * vacancy_summary, company_report, data_gaps; owner_statement_summary takes `owner`; daily_brief reads the Mail Center
 * waiting count (GET /api/supply-chain/mail-waiting). Period tools share one `period` convention (resolvePeriod).
 * Rate limit per person on tools/call only: 60 a minute, no daily limit, counted from mcp_calls (limitVerdict), each call
 * of a JSON-RPC batch counted (batches capped at MAX_BATCH, api/mcp/index.ts); over it the AI app gets a normal tool
 * result with isError, never a 500. When the counts cannot be read the call is refused (fail closed, security review
 * 14 Dec 2026). The admin leak check reads through readEndpoint, never
 * callTool, so it is not counted or limited.
 * Round 4b (owner, 26 Nov 2026; mcpWrite.ts): propose_mail_reply and propose_note, confirmed with confirm_action, each
 * behind its own switch (default off) and the main one. Round 4c (mcpVisibility.ts): tools/list and prompts/list show
 * only what the person can use (the session middleware's own module gate, accessFor); quick answers carry
 * structuredContent + outputSchema, an ERP link and money in RM; heavy summaries are reused for 60 s per person.
 * Round 5 (owner, 27 Nov 2026; mcpHowtoTools.ts, pure answers in mcpHowto.ts, data in howto/): process help: how_to,
 * module_overview, glossary, explain_error, onboarding, tailored to The Conts or Dream Crafter; canDo is the ERP's own
 * gate. Unanswered questions are logged (note no-guide) and listed on System > AI Connector.
 */
import { type Env, one } from './db';
import { MCP_INNER_HEADER, mcpInnerSecret, recallVerified, rememberVerified } from './mcpInner';
import { SEES_NOTHING, finishResult, redactForRole, seesFrom, stripQuoted, type Sees } from './mcpRedact';
import { classifyPath, moduleCatalog, readablePaths, redactSecrets, withholdSignInLinks, type RouteInfo } from './mcpAccess';
import { feedbackReady, feedbackStore, logCall, reserveCall, type McpIdentity } from './mcpStore';
import { clientVersionOf, errorClassOf, noteOrRefusal, questionOf, redactQuestion, reportWrongAnswer, WRONG_ANSWER_TOOL, type HubConfig, type Reporter } from './mcpWrongAnswer';
import { companyOf } from './meetingsHub';
import { dispatchGet } from './mcpDispatch';
import { apiRoutes } from './apiRoutes.generated';
import { originOf } from './mcpDiscovery';
import { ACTION_TOOLS, gateFor, runActionTool, type ToolContent } from './mcpActionTools';
import { WRITE_TOOLS } from './mcpWrite';
import { CHANGE_TOOLS, CHANGE_TOOL_NAMES, NAMED, REMOVAL_DESC } from './mcpChange';
import { catalogEntry, fenceAdmits, tierFor } from './mcpCatalog';
import { actionsEnabled, catalogSwitches, changeReady, mcpActionsReady, writeKindsReady, writeSwitches } from './mcpStore';
import { scmEngineConfigured } from './scmEngine';
import { AnswerCache, QUICK_OUTPUT_SCHEMA, STRUCTURED_TOOLS, cacheKey, noAccessText, parseQuickText, readToolAllowed, withLinksAndRm } from './mcpVisibility';
import { MORE_TOOLS, runMoreTool } from './mcpMoreTools';
import { checkReadAlarm, sizeOf } from './mcpReadAlarm';
import { CONTS4_TOOLS, runConts4Tool } from './mcpConts4Tools';
import { GET_DOCUMENT_TOOLS, runGetDocumentTool } from './mcpGetDocumentTools';
import { AUDIT_TRAIL_TOOLS, runAuditTrailTool } from './mcpAuditTrailTool';
import { METRIC_DEFINITION_TOOL, metricDefinition } from './mcpMetrics';
import { HOWTO_TOOLS, SCREEN_TOOLS, SHOW_ME_TOOLS, runHowtoTool } from './mcpHowtoTools';
import { BAD_MONTH, argRefusal } from './mcpArgs';
import { LIMIT_UNKNOWN_TEXT, RATE_LIMITED_STATUS, limitVerdict, todayStays } from './mcpMore';
import {
  FETCH_SPECS, PROMPTS, PROMPT_TOOLS, docTitle, findById, monthEnd, myToday, normaliseMonth, parseFetchId, pickFields, prevMonth, promptText,
  searchResults, summariseReservations, summariseBusiness, summariseToday, validRange,
} from './mcpQuick';
import { ALL_PAGES_MAX_ROWS, joinedReply, readAllPages } from './mcpAllPages';

export { originOf };

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
/** erp_get's cap (owner 2026-12-12: read a whole page's data in one call). */
export const MAX_RESULT_CHARS = 100_000;
const SERVER_INFO = { name: 'conts-erp', title: 'The Conts ERP', version: '1.5.0' };

/** The GET routes as list_modules and list_endpoints show them. */
export const mcpRouteInfo = (): RouteInfo[] => apiRoutes().map(r => ({ method: r.method, path: r.path }));

type ToolResult = { content: ToolContent[]; isError?: boolean; structuredContent?: Record<string, unknown> };
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

const INSTRUCTIONS = `You are connected to The Conts ERP as the signed-in staff member. The Conts manages short-stay rental units for their owners: units and buildings, owners and their contracts, reservations from Airbnb, Booking.com and Agoda, guests, cleaning and maintenance jobs, owner statements and payouts, expenses and utility bills, pricing and reviews, HR for field staff; plus the Dream Crafter supply chain screens (sales orders, purchasing, stock, transport).
Everything is limited to what this person may see and do in the ERP. Never guess figures a call did not return.
READ-ONLY, except the confirm-first actions management switched on (only those appear in your tool list): propose_meeting / propose_email prepare a meeting or an email; propose_mail_reply prepares a reply to a Mail Center email waiting for the person (thread_id from daily_brief); propose_note prepares a note on a reservation or a cleaning job. Each returns a summary and a confirmationId and changes NOTHING. Show the person that summary word for word and ask them to confirm; call confirm_action ONLY after they explicitly say yes in this conversation; if they say no or want changes, call cancel_action (and propose again). Never confirm on your own, never for anything they did not ask for. ANYTHING SENT OUTSIDE THE COMPANY (an email, a meeting invitation or a Mail Center reply with any recipient outside theconts.com / dreamcrafter.my; every other domain, gmail.com included, is outside) is never sent from the chat: after their yes, confirm_action only sends it to them for approval in the ERP (System > AI Connector, "AI actions waiting for your approval"), where they click Approve within 24 hours.
ANY OTHER CHANGE (only for the modules management switched on): list_write_actions shows every ERP action you may propose; propose_change {action_id, target, changes} (or a named one such as propose_reservation_status, propose_cleaning_assign, propose_maintenance_update) returns each field before -> after and a confirmationId, changing nothing. Same rule: show it, wait for an explicit yes, then confirm_action. REMOVALS: ${REMOVAL_DESC} Every other kind of deleting, removing, hiding or archiving: tell the person to do it in the ERP. HIGH-RISK actions (cancel, void, money, sending outside the company) are never done from the chat: after the person's yes, confirm_action only sends it to them for approval in the ERP; tell them to open System > AI Connector, "AI actions waiting for your approval", and click Approve (within 24 hours). You cannot approve it.
Document chains: document_flow {number_or_id} (a reservation's invoice, receipts, payments, owner and owner statement). PDFs: get_pdf {type, id}.
FILES: get_document, get_file, get_pdf, export_excel and show_me return the file itself IN the reply (an image, or an embedded file), never a download link. Big files come in parts: a reply over 10 MB says "Part 1 of N" and the next call; call again with part = 2..N (a PDF is split by pages, each part opens on its own; other files are byte ranges to join in order). Over 100 MB a file is refused with its name and size.
When the person asks for a document or record by its number or name ("send me HMA123456", "the statement for Tan 2026-11", "the photos of that repair"), call get_document {number}: it returns the key data, the PDF where the ERP makes one, and the list of files; then call get_file {id} for each file they want. Never pick a near match for them: if it lists close matches, ask which one.
ANSWER FAST: use a quick answer first. It is one call and already summarised:
- Occupancy, reservation income, average nightly price, earnings per available night, income per unit, owner payout estimate, split by channel, against last month: business_summary {month: "YYYY-MM"} (default this month).
- Reservations for a period (how many, nights, guest total, fees, expected payout, still owed, by channel and status, direct guests still owing, host payouts outstanding): reservations_summary {from, to} (default this month).
- Today (check-ins and checkouts with guest names, cleaning pending, open repairs, unread guest messages, what needs someone now): today_summary.
- A reservation by reference, or a guest, unit, building, owner, job or bill by name or phone: search {query}, then fetch {id} for the full record (or get_document when they want the document or its files).
- "What do I need to look at today?": daily_brief.
- Occupancy by building and unit: occupancy_summary {month}. Money owed to us (guests, customers): arrears_summary. Owner statements for a month: owner_statement_summary {month}. What we owe suppliers and contractors: payables_summary. Who is on leave or not in today (HR only): attendance_today.
- One unit (guest now, next reservation, tenant, arrears, owner): unit_overview {unit}. Contracts and tenancies ending: leases_expiring {days}. Earnings, average nightly price and earnings per available night by building: revenue_summary {period}. Cleaning and repairs today: housekeeping_today. Reservation pace (on the books for the next 30 / 60 / 90 days against last month / year): booking_pace. Channel mix: channel_mix {period}. Cancellations and no-shows: cancellations_summary {period}. Guest reviews and ratings: reviews_summary {period}. Units empty tonight, vacancy: vacancy_summary {days}. One owner's statements and payouts: owner_statement_summary {owner}. The management report for a company: company_report {period, company}. What data is missing: data_gaps.
- period (every period tool): today | week | month | last_month | quarter | year | custom (with from, to); or month "YYYY-MM" / quarter "YYYY-qN" / year "YYYY". Each compares with the period before.
- A list as an Excel file: export_excel {list, filters, from, to, fields}; the .xlsx comes back in the reply.
Only when no quick answer fits: list_modules, then list_endpoints for a module, then erp_get. With erp_get pass "fields" (only the keys you need) and query parameters (from / to dates, page / pageSize, q or search, status) to keep replies small.
Quick answers give money in RM. In erp_get replies money is in sen (RM x 100) where a field ends in Sen or is an amount. Dates are YYYY-MM-DD, Malaysia time.
If a call says "not available to your role" or names a missing access, tell the person their account does not have access to that data.
HELP ("how do I...", "where is...", "what does X mean", an error message): how_to {question} gives click-by-click steps with ERP links for the person's own company (The Conts' short-stay rental, or Dream Crafter's renovation); end-to-end chains (a reservation to the owner's payout, a renovation project from quotation to handover) come back as one flow. module_overview {module} explains a module; glossary {term} explains a term or abbreviation; explain_error {text} explains an ERP error message (read it off a screenshot if needed); onboarding {role} gives a new starter's first-week reading path. "Where do I open X?": where_is {thing} (sidebar path + a link that outlines the button). What a screen or button does: explain_screen. "Show me where": show_me {guide_id, step} or {path, label} returns a screenshot of The Conts' screen (test data: say so) with the button's box, the same picture with a red box drawn on it (as an attached SVG file), and the live-page link that outlines the button.
SCREENSHOTS: when the person sends a screenshot or photo of the ERP, read the address bar (the path after the domain, e.g. /owners/payouts) and the visible button, tab and heading labels, then call explain_screen {path, visible_text: [labels]}. Explain the page from its answer, not from guesses; point at buttons by their exact label and give the link. Follow the guide's steps and labels exactly; if canDo is false, tell the person to ask their supervisor or management for the permission. Guides are in English; answer in the person's language.
WHAT A FIGURE MEANS: metric_definition {id or question} says how a quick answer's figure is worked out, where it is read from, how fresh it is and who looks after it. A figure it does not list is not defined: say so, never work one out from other numbers.
WRONG NUMBER: when the person says a number they see in the ERP disagrees with a number you gave, call report_wrong_answer {question, mcp_value, staff_value, metric_id?, call_id?, note?} once. It files an IT request (no confirmation needed, nothing in the ERP changes); tell them the IT request number it returns. If it says IT must set the hub key, tell them exactly that.`;

const RO = { readOnlyHint: true, openWorldHint: false };
const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };
const TOOLS = [
  {
    name: 'business_summary', title: 'Business summary (quick answer)',
    description: "A month's occupancy, reservation income, average nightly price, earnings per available night, income per unit and owner payout estimate in ONE call, against the month before, with the split by channel. Same figures as the Dashboard.",
    inputSchema: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM. Default: this month.' } }, additionalProperties: false },
    annotations: RO,
  },
  {
    name: 'reservations_summary', title: 'Reservations summary (quick answer)',
    description: 'Reservations whose stay touches a date range in ONE call: count, nights, guest total, service fees, expected payout and still owed (RM), by channel, status and tab, plus direct guests still owing and host payouts outstanding. Same totals as the Reservations list. Default: this month.',
    inputSchema: {
      type: 'object',
      properties: { from: { type: 'string', description: 'YYYY-MM-DD. Default: the 1st of this month.' }, to: { type: 'string', description: 'YYYY-MM-DD. Default: the last day of this month.' } },
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: 'today_summary', title: 'Today (quick answer)',
    description: "Today's check-ins and checkouts (counts and every one: guest, unit, channel, the reservation's own check-in or checkout time, link; \"showing N of M\" with how to get the rest if a list is ever cut), cleaning pending, open maintenance jobs and unread guest messages, and the Dashboard's list of what needs someone now, each with its date (statements ready to send by month), in ONE call.",
    inputSchema: NO_ARGS, annotations: RO,
  },
  { name: 'whoami', title: 'Who am I connected as', description: 'The ERP account this connection uses.', inputSchema: NO_ARGS, annotations: RO },
  { name: 'list_modules', title: 'List ERP modules', description: 'The ERP modules (API path prefixes) with how many read endpoints each has. Use when no quick answer fits.', inputSchema: NO_ARGS, annotations: RO },
  {
    name: 'list_endpoints', title: 'List what a module can read',
    description: 'Every readable GET address under a module prefix (e.g. /api/reservations), with :id style placeholders.',
    inputSchema: { type: 'object', properties: { prefix: { type: 'string', description: 'Module prefix from list_modules' } }, required: ['prefix'], additionalProperties: false },
    annotations: RO,
  },
  {
    name: 'erp_get', title: 'Read from the ERP',
    description: `Read one ERP API address as the signed-in person (GET only) and return its JSON. Try a quick answer first. Large replies are cut at ${MAX_RESULT_CHARS} characters; pass "fields" and narrow them with query parameters. For a paged list set all_pages to read every page in one call (up to ${ALL_PAGES_MAX_ROWS} rows, counted as one lookup).`,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'API path without query string, with real ids in place of :id, e.g. /api/reservations' },
        query: { type: 'object', description: 'Query parameters, e.g. {"from":"2026-11-01","to":"2026-11-30"}', additionalProperties: { type: ['string', 'number', 'boolean'] } },
        fields: { type: 'array', items: { type: 'string' }, description: 'Only keep these keys (at any depth), e.g. ["externalRef","checkIn","checkOut","state"]. Makes big replies small and fast.' },
        all_pages: { type: 'boolean', description: `Read page 1, 2, 3... of a paged list (query "page") and join the rows, up to ${ALL_PAGES_MAX_ROWS} rows. Keep any page-size parameter (pageSize, limit) at its largest. The reply starts with allPages: rowsRead, total, nextPage (continue from there with query.page) and why reading stopped.` },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: RO,
  },
  ...MORE_TOOLS,
  ...CONTS4_TOOLS,
  ...HOWTO_TOOLS,
  METRIC_DEFINITION_TOOL,
  ...SCREEN_TOOLS,
  ...SHOW_ME_TOOLS,
  ...ACTION_TOOLS,
  ...WRITE_TOOLS,
  ...CHANGE_TOOLS,
  ...GET_DOCUMENT_TOOLS,
  ...AUDIT_TRAIL_TOOLS,
  WRONG_ANSWER_TOOL,
  {
    name: 'search', title: 'Search the ERP',
    description: 'Find reservations (by reference, guest name or phone), guests, units, buildings, owners, maintenance and cleaning jobs, expenses and utility bills, and supply chain records, by number or name. Returns ids to open with fetch.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'a reservation reference, guest, unit, building, owner or supplier name, or a phone number' } }, required: ['query'], additionalProperties: false },
    annotations: RO,
  },
  {
    name: 'fetch', title: 'Open a search result',
    description: 'The full record for an id returned by search (e.g. "reservation:abc123"): a reservation with its money, a guest, a unit, an owner, a job, a bill.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'An id from search' } }, required: ['id'], additionalProperties: false },
    annotations: RO,
  },
];

/** Tool names and titles, for the admin page's list. */
export const MCP_TOOL_NAMES = TOOLS.map(t => ({ name: t.name, title: t.title }));

export interface ReadResult { result: ToolResult; status: number; note: string; target: string; body: unknown; removed: string[] }

type ReadValue =
  | { ok: true; status: number; value: unknown; removed: string[]; masked?: string[]; target: string }
  | { ok: false; status: number; message: string; note: string; target: string };

/** What the person behind `token` sees (mcpRedact.ts seesFrom: management, or the Finance and Guests levels the
 *  screens use), for 60 s per token. A token not checked at the door in this isolate, or levels that cannot be read,
 *  see nothing extra: fail closed. */
const seesMemo = new Map<string, { p: Promise<Sees>; exp: number }>();
export function seesForToken(env: Env, token: string, now = Date.now()): Promise<Sees> {
  const hit = seesMemo.get(token);
  if (hit && hit.exp > now) return hit.p;
  const id = recallVerified<McpIdentity>(token, now);
  if (!id) return Promise.resolve(SEES_NOTHING);
  if (seesMemo.size > 500) for (const [k, v] of seesMemo) if (v.exp <= now) seesMemo.delete(k);
  const gate = gateFor(env, id.user.id);
  const p = Promise.all([gate.level('finance'), gate.level('guests')])
    .then(([f, g]) => seesFrom(id.user.role, f, g))
    .catch(e => { console.error('AI Connector: levels could not be read; masking', e); return SEES_NOTHING; });
  seesMemo.set(token, { p, exp: now + 60_000 });
  return p;
}

/** The text an AI app gets for a fault on the ERP side (a 5xx): never the ERP's own message, which is logged here. */
export const SERVER_FAULT_TEXT = 'The ERP could not answer this just now (a fault on the ERP side, logged for IT). Try again in a little while.';

/** Reads one endpoint as the person behind `token`: the path gate, the in-process GET (the middleware and the handler
 *  decide access, as for their browser), then credential fields stripped. Every read goes through here: erp_get, the
 *  quick answers, search and fetch. */
async function readValue(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, token: string, rawPath: string, query: Record<string, unknown> | undefined): Promise<ReadValue> {
  const d = classifyPath(rawPath);
  if (!d.ok) return { ok: false, status: 400, message: d.reason, note: 'blocked path', target: String(rawPath ?? '').slice(0, 300) };
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query && typeof query === 'object' ? query : {})) {
    if (v === undefined || v === null || typeof v === 'object') continue;
    qs.set(k, String(v));
  }
  const target = d.path + (qs.toString() ? `?${qs}` : '');
  const res = await dispatchGet(new Request(originOf(request) + target, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}`, [MCP_INNER_HEADER]: mcpInnerSecret(), accept: 'application/json', 'user-agent': 'Conts AI Connector' },
  }), env, waitUntil);
  const ctype = res.headers.get('content-type') ?? '';
  const body = ctype.includes('json') ? await res.json().catch(() => null) : null;
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  if (res.status >= 500) {
    console.error('AI Connector read failed', res.status, d.path, typeof message === 'string' ? message.slice(0, 500) : ctype);
    return { ok: false, status: res.status, message: SERVER_FAULT_TEXT, note: `server error ${res.status}`, target };
  }
  if (res.status === 401 || res.status === 403) {
    const why = typeof message === 'string' ? ` The ERP says: ${message}` : '';
    return { ok: false, status: res.status, message: `Not available to your role: your ERP account does not have access to this.${why}`, note: 'no access', target };
  }
  if (!ctype.includes('json')) {
    return { ok: false, status: res.status, message: `This endpoint returns a file (${ctype.split(';')[0] || 'unknown type'}), not data. Open it in the ERP instead.`, note: 'not data', target };
  }
  if (res.status >= 400) {
    const msg = typeof message === 'string' ? message : `the request failed (${res.status})`;
    return { ok: false, status: res.status, message: `The ERP answered: ${msg}`, note: msg.slice(0, 120), target };
  }
  const { value: noSecrets, removed } = redactSecrets(body);
  // Security review (14 Dec 2026): a reset, invitation or one-time sign-in link never reaches the AI app, as a field
  // or inside any text it reads (mcpAccess.ts withholdSignInLinks).
  const { value: clean, withheld } = withholdSignInLinks(noSecrets);
  for (const k of withheld) removed.add(k === 'text' ? 'sign-in links in text' : k);
  // Security review (14 Dec 2026): what the person's role does not see on the ERP's screens is masked here too, so no
  // summary, export or proposal is built from it.
  const { value, masked } = redactForRole(clean, await seesForToken(env, token), d.path);
  return { ok: true, status: res.status, value, removed: [...removed], ...(masked.size ? { masked: [...masked] } : {}), target };
}

/** erp_get: one endpoint as JSON text, only `fields` when given, cut at MAX_RESULT_CHARS. Shared with the leak check
 *  (api/ai-connector/admin/leak-check). */
export async function readEndpoint(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, token: string, rawPath: string, query: Record<string, unknown> | undefined, fields: string[] = []): Promise<ReadResult> {
  const r = await readValue(request, env, waitUntil, token, rawPath, query);
  if (!r.ok) return { result: text(r.message, true), status: r.status, note: r.note, target: r.target, body: null, removed: [] };
  let out = JSON.stringify(pickFields(r.value, fields));
  const cut = out.length > MAX_RESULT_CHARS;
  if (cut) out = out.slice(0, MAX_RESULT_CHARS);
  const notes: string[] = [];
  if (r.removed.length) notes.push(`Credential fields removed: ${r.removed.join(', ')}.`);
  if (r.masked?.length) notes.push(`Not shown to your role: ${r.masked.join(', ')}.`);
  if (cut) notes.push(`Reply cut at ${MAX_RESULT_CHARS} characters. Pass "fields" and narrow it with query parameters (dates, page / pageSize, search), or use a quick answer.`);
  return { result: text((notes.length ? `${notes.join(' ')}\n` : '') + out), status: r.status, note: cut ? 'cut' : '', target: r.target, body: r.value, removed: r.removed };
}

/** erp_get with all_pages: every page of one list endpoint, joined, cut at a whole row when too long. */
export async function readAllPagesEndpoint(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, token: string, rawPath: string, query: Record<string, unknown> | undefined, fields: string[]): Promise<{ result: ToolResult; status: number; note: string; target: string }> {
  const startPage = Math.max(1, Math.floor(Number(query?.page ?? 1)) || 1);
  let target = String(rawPath ?? '').slice(0, 300);
  const removed = new Set<string>(), masked = new Set<string>();
  const r = await readAllPages(async (page) => {
    const v = await readValue(request, env, waitUntil, token, rawPath, { ...(query ?? {}), page });
    if (page === startPage) target = v.target;
    if (!v.ok) return v;
    for (const k of v.removed) removed.add(k);
    for (const k of v.masked ?? []) masked.add(k);
    return { ok: true, value: v.value };
  }, startPage);
  if (!r.ok) return { result: text(r.message, true), status: r.status, note: r.note, target };
  const picked = r.rows.map((row) => pickFields(row, fields));
  const render = (n: number): string => {
    const joined = joinedReply({ ...r, rows: picked.slice(0, n) }) as { allPages: Record<string, unknown> };
    if (n < picked.length) joined.allPages = { ...joined.allPages, rowsReturned: n, cutBecause: `reply over ${MAX_RESULT_CHARS} characters: pass fields, or continue with query.page` };
    return JSON.stringify(fields.length ? { allPages: joined.allPages, ...(pickFields(joined, fields) as Record<string, unknown>) } : joined);
  };
  let keep = picked.length;
  let out = render(keep);
  if (out.length > MAX_RESULT_CHARS) {
    let lo = 0;
    let hi = keep;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (render(mid).length <= MAX_RESULT_CHARS) lo = mid;
      else hi = mid - 1;
    }
    keep = lo;
    out = render(keep);
  }
  const note = (removed.size ? `Credential fields removed: ${[...removed].join(', ')}.\n` : '') + (masked.size ? `Not shown to your role: ${[...masked].join(', ')}.\n` : '');
  return { result: text(note + out), status: 200, note: `all_pages: ${r.pagesRead} pages, ${r.rows.length} rows`, target: `${target} [all_pages]` };
}

/** A quick answer: the summary as JSON, or the first refusal / error among the reads it cannot do without. */
function quickResult(summary: () => unknown, needed: ReadValue[]): { result: ToolResult; status: number; note: string } {
  const failed = needed.find(x => !x.ok);
  if (failed && !failed.ok) return { result: text(failed.message, true), status: failed.status, note: failed.note };
  return { result: text(JSON.stringify(summary())), status: 200, note: '' };
}


/* ---------- round 4c: who may use which tool (P1), the answer cache (P4), structured output + links (P3, P5) ---------- */

const ACTION_NAMES = new Set(['propose_meeting', 'propose_email', 'confirm_action', 'cancel_action', 'propose_mail_reply', 'propose_note', ...CHANGE_TOOL_NAMES]);

/** Which tools this person can use: read tools by the session middleware's own module gate on the endpoints they read
 *  (mcpVisibility.ts TOOL_NEEDS), action tools by their switches and the gate on the write they make. Memoised per
 *  call; nothing is read for a tool that needs no check. */
async function toolAccess(env: Env, id: McpIdentity): Promise<(name: string) => Promise<boolean>> {
  const gate = gateFor(env, id.user.id);
  const memo = new Map<string, Promise<boolean>>();
  const can = (method: string, path: string) => {
    const k = `${method} ${path}`;
    let v = memo.get(k);
    if (!v) memo.set(k, (v = gate(method, path)));
    return v;
  };
  // The switches are read only when an action tool is asked about (a read tool's call never reads them).
  let state: Promise<{ main: boolean; writeReady: boolean; sw: { mail_reply: boolean; note: boolean }; cat: { modules: Record<string, boolean>; high: boolean } | null }> | null = null;
  const actions = () => (state ??= (async () => {
    const main = (await mcpActionsReady(env)) && (await actionsEnabled(env));
    const writeReady = main && (await writeKindsReady(env));
    const cat = main && (await changeReady(env)) ? await catalogSwitches(env) : null;
    return { main, writeReady, sw: writeReady ? await writeSwitches(env) : { mail_reply: false, note: false }, cat };
  })());
  return async (name: string) => {
    if (!ACTION_NAMES.has(name)) return readToolAllowed(name, p => can('GET', p));
    const { main, writeReady, sw, cat } = await actions();
    // propose_meeting books through the Meetings hub relay, which is never offered (review of #1765): not listed.
    if (name === 'propose_meeting') return main && fenceAdmits(catalogEntry('meeting_book')!);
    if (name === 'confirm_action' || name === 'cancel_action') return main;
    // The write catalog (mcpChange.ts): listed while a module is switched on; a named wrapper while its own module
    // (and, for an always-high action, the high-risk switch) is on and the person may make that write.
    if (name === 'list_write_actions' || name === 'propose_change') return !!cat && Object.values(cat.modules).some(Boolean);
    const w = NAMED.find(x => x.name === name);
    if (w) {
      const e = catalogEntry(w.entry);
      if (!e || !cat || !cat.modules[e.module] || (tierFor(e, {}) === 'high' && !cat.high)) return false;
      return can(e.method, e.path.replace(/:\w+/g, 'x'));
    }
    if (name === 'propose_email') return main && scmEngineConfigured(env) && (await can('POST', '/api/supply-chain/engine-session'));
    if (name === 'propose_mail_reply') {
      // The Mail Center area is checked by its handlers, not by path (GET /api/supply-chain/mail-waiting: levels.mail).
      return writeReady && sw.mail_reply && scmEngineConfigured(env) && (await gate.level('mail')) !== 'none' && (await can('POST', '/api/supply-chain/engine-session'));
    }
    return writeReady && sw.note && ((await can('PATCH', '/api/reservations/x/details')) || (await can('PATCH', '/api/housekeeping/tasks/x')));
  };
}

/** tools/list: only the tools this person can use; the quick answers with their open outputSchema. */
async function visibleTools(env: Env, id: McpIdentity): Promise<Record<string, unknown>[]> {
  const ok = await toolAccess(env, id);
  const flags = await Promise.all(TOOLS.map(t => ok(t.name)));
  return TOOLS.filter((_, i) => flags[i]).map(t => (STRUCTURED_TOOLS.has(t.name) ? { ...t, outputSchema: QUICK_OUTPUT_SCHEMA } : t));
}

/** Successful heavy summaries, reused for 60 s per person + role + tool + arguments (mcpVisibility.ts). */
const answerCache = new AnswerCache<{ result: ToolResult; target: string; note: string }>();

/** A quick answer also as structuredContent, with its ERP link and money in RM; the text carries the same JSON. */
function structured(name: string, r: ToolResult, origin: string): ToolResult {
  const first = r.content[0];
  const raw = first && first.type === 'text' ? first.text : '';
  const v = parseQuickText(raw);
  if (!v) return { ...r, structuredContent: { text: raw } };
  const value = withLinksAndRm(name, v, origin);
  return { ...r, content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

async function callTool(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, id: McpIdentity, token: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const t0 = Date.now();
  let status = 200, note = '', target = '';
  let question: string | null = null, metricIds: string[] | null = null;
  let logId: string | null = null;
  let result: ToolResult;
  const read = (path: string, q?: Record<string, unknown>) => readValue(request, env, waitUntil, token, path, q);
  // The reads below (and their role masking) know this person by the token.
  rememberVerified(token, id);
  // A value an AI app copied from a quoted record never carries the label into the ERP.
  args = stripQuoted(args);
  try {
    const ctx = { request, env, waitUntil, id, token, origin: originOf(request), read };
    // Counted and logged in ONE locked step (reserveCall), so parallel calls cannot pass on the same count. A failed
    // count refuses the call (fail closed).
    const reserved = await reserveCall(env, { tokenId: id.tokenId, userId: id.user.id, clientId: id.clientId, tool: name }).catch(e => { console.error('AI Connector rate count failed', e); return null; });
    logId = reserved?.logId ?? null;
    const over = reserved ? reserved.over : limitVerdict(null);
    // Round 4c P1: a read tool hidden from this person's tools/list answers "no access" when called directly (the same
    // gate the list uses). Action tools keep their own plain refusals (switched off, the ERP's permission).
    const hidden = !over && !ACTION_NAMES.has(name) && TOOLS.some(t => t.name === name) && !(await (await toolAccess(env, id))(name));
    // An argument the tool does not take is refused, never dropped: after the limit and the access check, so neither changes.
    const wrong = over || hidden ? null : argRefusal(TOOLS, name, args);
    const key = over || hidden || wrong ? null : cacheKey(id.user.id, id.user.role, name, args);
    const cached = key ? answerCache.get(key) : null;
    const acted = over || hidden || wrong || cached ? null : (await runMoreTool(name, args, ctx)) ?? (await runConts4Tool(name, args, ctx)) ?? (await runHowtoTool(name, args, ctx)) ?? (await runActionTool(name, args, ctx)) ?? (await runGetDocumentTool(name, args, ctx)) ?? (await runAuditTrailTool(name, args, ctx));
    if (over) {
      result = text(over, true);
      status = RATE_LIMITED_STATUS;
      note = over === LIMIT_UNKNOWN_TEXT ? 'limit check failed' : over.startsWith('Daily') ? 'daily limit' : 'rate limited';
    } else if (hidden) {
      result = text(noAccessText(name), true);
      status = 403;
      note = 'no access';
      target = name;
    } else if (wrong) {
      result = text(wrong, true);
      status = 400;
      note = 'unknown argument';
      target = name;
    } else if (cached) {
      ({ result, target } = cached);
      note = cached.note ? `cached,${cached.note}` : 'cached';
    } else if (acted) {
      ({ result, status, note, target } = acted);
    } else if (name === WRONG_ANSWER_TOOL.name) {
      // Phase 2: files one hub ticket with Conts's own hub key; writes nothing in the ERP but mcp_feedback.
      const o = await wrongAnswer(env, id, args);
      ({ status, note, target } = o);
      question = o.questionRedacted;
      metricIds = o.metricIds;
      result = o.ok && o.structured ? text(JSON.stringify({ message: o.text, ...o.structured })) : text(o.text, !o.ok);
    } else if (name === METRIC_DEFINITION_TOOL.name) {
      const o = metricDefinition(args);
      ({ note, target } = o);
      result = text(JSON.stringify(o.body));
    } else if (name === 'whoami') {
      const actions = (await mcpActionsReady(env)) && (await actionsEnabled(env));
      const sw = actions && (await writeKindsReady(env)) ? await writeSwitches(env) : null;
      const cat = actions && (await changeReady(env)) ? await catalogSwitches(env) : null;
      const mods = cat ? Object.entries(cat.modules).filter(([, v]) => v).map(([k]) => k) : [];
      const on = ['meetings', 'email', ...(sw?.mail_reply ? ['Mail Center replies'] : []), ...(sw?.note ? ['notes on reservations and cleaning jobs'] : []),
        ...(mods.length ? [`changes in ${mods.join(', ')}${cat?.high ? ' (high-risk ones too, each approved by the person in the ERP)' : ''}`] : [])];
      result = text(JSON.stringify({ system: 'The Conts ERP', address: originOf(request), name: id.user.fullName, email: id.user.email, role: id.user.role, readOnly: !actions, actions: actions ? `${on.join(', ')}, each confirmed by you first, only where your ERP access allows` : 'off', highRisk: cat?.high ? 'on: each one also needs your Approve in The Conts ERP, System > AI Connector' : 'off' }));
    } else if (name === 'list_modules') {
      const actions = (await mcpActionsReady(env)) && (await actionsEnabled(env));
      result = text(JSON.stringify({ system: 'The Conts ERP', readOnly: !actions, changes: actions ? 'These are the read addresses. For a change call list_write_actions, then propose_change.' : 'AI actions are switched off.', modules: moduleCatalog(mcpRouteInfo()), tip: 'Try a quick answer first (business_summary, reservations_summary, today_summary, occupancy_summary, arrears_summary, owner_statement_summary, attendance_today, payables_summary, daily_brief, unit_overview, leases_expiring, revenue_summary, housekeeping_today, booking_pace, channel_mix, cancellations_summary, reviews_summary, vacancy_summary, company_report, data_gaps, search). Else call list_endpoints with a prefix, then erp_get with "fields". A module your account cannot open answers "not available to your role".' }));
    } else if (name === 'list_endpoints') {
      const prefix = String(args.prefix ?? '');
      target = prefix.slice(0, 300);
      const d = classifyPath(prefix);
      if (!d.ok) { result = text(d.reason, true); status = 400; }
      else result = text(JSON.stringify({ prefix: d.path, endpoints: readablePaths(mcpRouteInfo(), d.path).slice(0, 300) }));
    } else if (name === 'erp_get') {
      const fields = Array.isArray(args.fields) ? (args.fields as unknown[]).map(String).filter(Boolean).slice(0, 40) : [];
      const query = args.query as Record<string, unknown> | undefined;
      const r = args.all_pages === true
        ? await readAllPagesEndpoint(request, env, waitUntil, token, String(args.path ?? ''), query, fields)
        : await readEndpoint(request, env, waitUntil, token, String(args.path ?? ''), query, fields);
      ({ result, status, note, target } = r);
    } else if (name === 'business_summary') {
      const today = myToday();
      const month = normaliseMonth(args.month, today);
      target = `business:${month ?? 'bad month'}`;
      if (!month) { result = text(BAD_MONTH, true); status = 400; }
      else {
      const [cur, prev, ch] = await Promise.all([
        read('/api/dashboard/kpis', { period: month }), read('/api/dashboard/kpis', { period: prevMonth(month) }), read('/api/dashboard/channels', { period: month }),
      ]);
      // Only the month itself must open; the comparison and the channel split are extras.
      ({ result, status, note } = quickResult(() => summariseBusiness(month, today, cur.ok ? cur.value : null, prev.ok ? prev.value : null, ch.ok ? ch.value : null), [cur]));
      }
    } else if (name === 'reservations_summary') {
      const today = myToday();
      const range = validRange(args.from ?? `${today.slice(0, 7)}-01`, args.to ?? monthEnd(today.slice(0, 7)));
      if (!range) { result = text('Give from and to as YYYY-MM-DD (from on or before to, at most 400 days).', true); status = 400; }
      else {
        target = `reservations:${range.from}..${range.to}`;
        // The Reservations list's totals, counts and to-do cards cover the whole filtered set; size 25 is its smallest page.
        const r = await read('/api/reservations', { view: 'all', from: range.from, to: range.to, size: 25 });
        ({ result, status, note } = quickResult(() => summariseReservations(range, r.ok ? r.value : null), [r]));
      }
    } else if (name === 'today_summary') {
      target = 'today';
      // The counts, what needs someone, and who arrives and leaves today (the Reservations list's to-do cards), together.
      // Every arrival and departure (the one all_pages rule), never a silently cut list.
      const every = (todo: string) => readAllPages(async page => {
        const v = await read('/api/reservations', { todo, size: 200, page });
        return v.ok ? { ok: true, value: v.value } : v;
      }, 1);
      const [t, ex, inn, out] = await Promise.all([read('/api/dashboard/today'), read('/api/dashboard/exceptions'), every('arriving'), every('departing')]);
      ({ result, status, note } = quickResult(() => ({
        ...summariseToday(t.ok ? t.value : null, ex.ok ? ex.value : null),
        ...(inn.ok ? { checkInsToday: todayStays(originOf(request), inn, 'in') } : {}),
        ...(out.ok ? { checkOutsToday: todayStays(originOf(request), out, 'out') } : {}),
      }), [t]));
    } else if (name === 'search') {
      const q = String(args.query ?? args.q ?? '').trim().slice(0, 60);
      target = `search:${q}`;
      if (!q) { result = text('Give something to search for: a reservation reference, a name or a phone number.', true); status = 400; }
      else {
        const r = await read('/api/search', { q });
        if (!r.ok) { result = text(r.message, true); status = r.status; note = r.note; }
        else {
          const { results, partial } = searchResults(r.value, originOf(request));
          if (partial) note = 'supply chain search incomplete';
          result = text(JSON.stringify({ results }));
        }
      }
    } else if (name === 'fetch') {
      const f = parseFetchId(args.id);
      target = `fetch:${String(args.id ?? '').slice(0, 200)}`;
      const spec = f ? FETCH_SPECS[f.kind] : undefined;
      if (!f) { result = text('Give an id from search, e.g. reservation:abc123.', true); status = 400; }
      else if (!spec) { result = text(`A ${f.kind.replace(/_/g, ' ')} is a supply chain record: open it with the link search gave.`, true); status = 400; }
      else {
        const r = await read(spec.path(f.rowId), spec.query?.(f.rowId));
        const doc = r.ok ? (spec.pick ? findById(r.value, f.rowId) : r.value) : null;
        if (!r.ok) { result = text(r.message, true); status = r.status; note = r.note; }
        else if (!doc) { result = text('That record was not found, or your account cannot see it.', true); status = 404; }
        else {
          const full = JSON.stringify(doc);
          const cut = full.length > MAX_RESULT_CHARS;
          // A record too large for one reply says so inside the text and beside it (drill, 25 Dec 2026).
          const body = cut ? `${full.slice(0, MAX_RESULT_CHARS)}\n[Cut: ${MAX_RESULT_CHARS} of ${full.length} characters shown. This is not the whole record; read the part you need with erp_get and fields.]` : full;
          result = text(JSON.stringify({
            id: `${f.kind}:${f.rowId}`, title: docTitle(f.kind, doc), text: body, url: originOf(request) + spec.page(f.rowId),
            metadata: { kind: f.kind, source: r.target, fieldsRemoved: r.removed },
            ...(cut ? { truncated: true, shownCharacters: MAX_RESULT_CHARS, fullCharacters: full.length } : {}),
          }));
        }
      }
    } else {
      result = text(`Unknown tool: ${name}`, true);
      status = 400;
    }
  } catch (e) {
    console.error('AI Connector tool failed', name, e);
    result = text('That lookup failed on the ERP side. Try again, or narrow the question.', true);
    status = 500;
    note = `error: ${redactQuestion(e instanceof Error ? e.message : String(e))}`.slice(0, 160);
  }
  const ckey = cacheKey(id.user.id, id.user.role, name, args);
  if (ckey && !note.startsWith('cached') && !result.isError && status === 200) answerCache.set(ckey, { result, target, note });
  if (STRUCTURED_TOOLS.has(name) && !result.isError) result = structured(name, result, originOf(request));
  result = finishResult(name, result, await seesForToken(env, token));
  waitUntil(logCall(env, { logId, tokenId: id.tokenId, userId: id.user.id, clientId: id.clientId, tool: name, target, status, ok: !result.isError, note: noteOrRefusal(note, !result.isError, result.content[0]), ms: Date.now() - t0, size: sizeOf(result.content),
    questionRedacted: question ?? (questionOf(args) || null), metricIds, errorClass: errorClassOf(status, !result.isError, note),
    clientVersion: clientVersionOf(request.headers.get('user-agent')) })
    .then(() => checkReadAlarm(env, { id: id.user.id, fullName: id.user.fullName })));
  return result;
}

/** report_wrong_answer for the signed-in person: the reporter from the ERP's own user row (as meetingsHub.ts), the hub
 *  key IT Support already uses, mcp_feedback as the local record. */
async function wrongAnswer(env: Env, id: McpIdentity, args: Record<string, unknown>) {
  if (!(await feedbackReady(env))) {
    return { ok: false, status: 503, text: 'Wrong-answer reports are not set up on this ERP yet (database update 0536 is pending). Tell IT directly for now.', note: 'mcp_feedback missing', target: WRONG_ANSWER_TOOL.name, questionRedacted: questionOf(args), metricIds: null, structured: undefined };
  }
  const me = await one<{ email: string | null; full_name: string | null; side: string | null; department: string | null }>(env,
    `SELECT u.email, u.full_name, CASE WHEN d.side IN ('conts','dream_crafter') THEN d.side ELSE u.side END AS side, d.name AS department
       FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ?`, id.user.id);
  const reporter: Reporter = {
    id: id.user.id, reporterId: id.user.id, name: me?.full_name || id.user.fullName || id.user.email, email: me?.email || id.user.email,
    company: companyOf(me?.side), department: me?.department ?? null,
  };
  const base = (env.IT_HUB_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.IT_HUB_API_KEY ?? '').trim();
  const hub: HubConfig | null = base && key ? { base, key } : null;
  return reportWrongAnswer({
    reporter, hub, store: feedbackStore(env), fetch: (input, init) => fetch(input, init), now: new Date(), mcpVersion: SERVER_INFO.version,
    newId: () => `mcpf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
  }, args);
}

export interface RpcReq { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }

/** One JSON-RPC message; null for a notification (no reply). */
export async function handleRpc(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, id: McpIdentity, token: string, m: RpcReq): Promise<unknown> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: m?.id ?? null, result });
  if (!m || typeof m !== 'object') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  switch (m.method) {
    case 'initialize': {
      const asked = String(m.params?.protocolVersion ?? '');
      const protocolVersion = MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0];
      return reply({ protocolVersion, capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
    }
    case 'ping': return reply({});
    // Round 4c P1: only the tools this person can use.
    case 'tools/list': return reply({ tools: await visibleTools(env, id) });
    case 'tools/call': return reply(await callTool(request, env, waitUntil, id, token, String(m.params?.name ?? ''), (m.params?.arguments as Record<string, unknown> | undefined) ?? {}));
    case 'resources/list': return reply({ resources: [] });
    case 'prompts/list': {
      // Round 4c P2: a prompt shows when the person can use at least one of its tools.
      const ok = await toolAccess(env, id);
      const shown = await Promise.all(PROMPTS.map(async p => {
        for (const t of PROMPT_TOOLS[p.name] ?? []) if (await ok(t)) return true;
        return !(p.name in PROMPT_TOOLS);
      }));
      return reply({ prompts: PROMPTS.filter((_, i) => shown[i]) });
    }
    case 'prompts/get': {
      const pname = String(m.params?.name ?? '');
      const ptext = promptText(pname, (m.params?.arguments as Record<string, unknown> | undefined) ?? {});
      if (ptext === null) return { jsonrpc: '2.0', id: m.id ?? null, error: { code: -32602, message: `Unknown prompt: ${pname}` } };
      return reply({ description: PROMPTS.find(x => x.name === pname)?.description ?? '', messages: [{ role: 'user', content: { type: 'text', text: ptext } }] });
    }
    default:
      if (m.id === undefined || m.id === null || (m.method ?? '').startsWith('notifications/')) return null;
      return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method ?? ''}` } };
  }
}

/* ---------- round 4d: the morning brief and urgent alerts (mcpProactiveRun.ts) ---------- */

/** A tool call AS the person behind `token` (a real connector token issued for them, client mcpc_morning_brief), through
 *  the same callTool a question from Claude takes: the tool gate, the in-process reads as the person, the redaction and
 *  the mcp_calls log row. The brief's calls are not counted toward the person's rate limit (RATE_SQL). */
export function runToolAs(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, id: McpIdentity, token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  return callTool(request, env, waitUntil, id, token, name, args);
}

export type PersonRead = { ok: true; value: unknown } | { ok: false; status: number; message: string };

/** One read AS the person, through the same readValue every tool uses (path gate, session middleware, the handler's own
 *  checks, credential fields stripped). Not a tool call, so nothing is written to mcp_calls: the alert check runs every
 *  15 minutes and only the emails it sends are logged. */
export async function readAsPerson(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, token: string, path: string, query?: Record<string, unknown>): Promise<PersonRead> {
  const r = await readValue(request, env, waitUntil, token, path, query);
  return r.ok ? { ok: true, value: r.value } : { ok: false, status: r.status, message: r.message };
}
