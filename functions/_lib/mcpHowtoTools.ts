/**
 * AI Connector process help tools (owner, 27 Nov 2026): how_to, module_overview, glossary, explain_error, onboarding.
 * Called from mcpServer.ts callTool, which applies the rate limit and logs every call in mcp_calls. The answers are
 * pure (mcpHowto.ts); this file only supplies the person's access and company and records unanswered questions.
 *
 * RBAC: canDo is the session middleware's own gate (mcpActionTools.ts gateFor: access.ts accessFor + refusalFor) for
 * each "METHOD /api/path" a guide names, and the person's level (levelAt) for each "area:<key>:<level>": the same
 * checks the connector's tools/list and actions use, so nothing here is a connector-only rule. The help itself reads no
 * ERP data, so every connected person can use it; what they may DO is told per guide.
 *
 * Company: the person's side (Users and roles: The Conts, Dream Crafter or both; management sees both) picks the
 * guides, unless the call names a company.
 *
 * Gap log: a question no guide answered is logged with the note `no-guide` and the question (personal data stripped)
 * as the target, so System > AI Connector lists what to write next.
 */
import type { Outcome, ToolCtx } from './mcpActionTools';
import { gateFor } from './mcpActionTools';
import { sessionState } from './auth';
import { HOWTO_TOOL_NAMES, NO_GUIDE_NOTE, explainError, glossary, helpOutcome, howTo, moduleOverview, onboarding, pageLink, scrubQuestion, type Access } from './mcpHowto';

import { SCREEN_TOOLS, explainScreen, whereIs } from './mcpScreens';
import { SHOW_ME_TOOL, annotatedSvg, resolveShot, showMeText } from './mcpShowMe';
import { HELP_SHOTS_CAPTURED_AT } from './howto/helpShots';
import { filePart, safeName } from './mcpFileParts';

export { HOWTO_TOOLS } from './mcpHowto';
export { SCREEN_TOOLS } from './mcpScreens';
export const SHOW_ME_TOOLS = [SHOW_ME_TOOL];
const SCREEN_TOOL_NAMES = new Set(SCREEN_TOOLS.map(t => t.name));

/** The person's access as the ERP checks it, and their side ('' = both). */
export function accessFor(c: ToolCtx): { access: Access; side: () => Promise<string> } {
  const gate = gateFor(c.env, c.id.user.id);
  let side: Promise<string> | null = null;
  return {
    access: { gate: (method, path) => gate(method, path), level: area => gate.level(area) },
    // Management always sees both sides (access.ts closedBySide), so it gets every guide.
    side: () => (side ??= sessionState(c.env, c.id.user.id).then(s => (s.user?.kind === 'management' || c.id.user.role === 'management' ? 'both' : s.user?.side ?? 'both')).catch(() => 'both')),
  };
}

/** show_me: the plain WebP screenshot as an image item (Claude rejects SVG images), the annotated picture (red box,
 *  arrow, caption) as an SVG file in the same reply, the box and the live-page link. No links to files. */
async function showMe(args: Record<string, unknown>, c: ToolCtx): Promise<Outcome> {
  const r = resolveShot(args);
  const text = (v: unknown) => ({ type: 'text' as const, text: JSON.stringify(v) });
  if ('error' in r) {
    const link = r.page ? pageLink(c.origin, r.page, r.label || undefined) : null;
    return { result: { content: [text({ matched: false, message: r.error, ...(link ? { openThePage: link } : {}) })] }, status: 200, note: NO_GUIDE_NOTE, target: scrubQuestion(String(args.label ?? args.guide_id ?? args.path ?? 'show_me')) };
  }
  const { hit, caption } = r;
  const target = `show_me ${hit.page} ${hit.label}`.slice(0, 200);
  const url = `${c.origin}/help-shots/${hit.shot.file}`;
  const res = await (c.env.ASSETS ? c.env.ASSETS.fetch(new Request(url)) : fetch(url)).catch(() => null);
  if (!res || !res.ok) return { result: { content: [text({ ...showMeText(hit, c.origin, caption, null, HELP_SHOTS_CAPTURED_AT), problem: 'The screenshot could not be loaded; use openThePage: it outlines the button on the real page.' })] }, status: 200, note: 'shot missing', target };
  const webp = new Uint8Array(await res.arrayBuffer());
  const base = safeName(`${hit.page} ${hit.label}`);
  const shot = await filePart({ bytes: webp, fileName: `${base}.webp`, mimeType: 'image/webp', uriKind: 'show-me', uriId: base, part: 1, callFor: () => '' });
  if (!shot.ok || shot.item.type !== 'image') return { result: { content: [text({ ...showMeText(hit, c.origin, caption, null, HELP_SHOTS_CAPTURED_AT), problem: 'The screenshot is too large to send; use openThePage.' })] }, status: 200, note: 'shot too large', target };
  const svg = await filePart({ bytes: new TextEncoder().encode(annotatedSvg(hit, shot.item.data, caption)), fileName: `${base}-annotated.svg`, mimeType: 'image/svg+xml', uriKind: 'show-me', uriId: base, part: 1, callFor: () => '' });
  const annotated = svg.ok ? svg.meta.fileName : null;
  return {
    result: { content: [shot.item, ...(svg.ok ? [svg.item] : []), text(showMeText(hit, c.origin, caption, annotated, HELP_SHOTS_CAPTURED_AT))] },
    status: 200, note: '', target,
  };
}

export async function runHowtoTool(name: string, args: Record<string, unknown>, c: ToolCtx): Promise<Outcome | null> {
  if (name === 'show_me') return showMe(args, c);
  if (!HOWTO_TOOL_NAMES.has(name) && !SCREEN_TOOL_NAMES.has(name)) return null;
  const { access, side } = accessFor(c);
  const ans =
    name === 'explain_screen' ? await explainScreen(args, c.origin, access)
    : name === 'where_is' ? await whereIs(args, c.origin, access, await side())
    : name === 'how_to' ? await howTo(args, c.origin, access, await side())
    : name === 'module_overview' ? await moduleOverview(args, c.origin, access, await side())
    : name === 'glossary' ? glossary(args, c.origin)
    : name === 'explain_error' ? explainError(args)
    : await onboarding(args, c.origin, access, await side());
  return helpOutcome(name, args, ans);
}
