/* What a connector tool does with an argument it cannot use: it says so (drill, 25 Dec 2026). Before this, a misspelt or
 * invented argument was dropped and the tool answered a wider question than the one asked, as if nothing had happened. */

/** Other names some tools already took before unknown ones were refused. They keep working. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  search: ['q'], unit_overview: ['query'], get_document: ['id'], get_file: ['fileId'], document_flow: ['id', 'number'],
  propose_note: ['id', 'text'], propose_mail_reply: ['threadId', 'text'],
};
type ToolShape = { name: string; inputSchema: { properties?: object } };

/** Null when every argument is one the tool takes, else what to say. It names the argument, never its value. */
export function argRefusal(tools: readonly ToolShape[], name: string, args: unknown): string | null {
  const t = tools.find(x => x.name === name);
  if (!t) return null;
  const takes = Object.keys(t.inputSchema.properties ?? {});
  if (!args || typeof args !== 'object' || Array.isArray(args)) return `Nothing was read or changed: the arguments of ${name} must be an object.`;
  const known = new Set([...takes, ...(ALSO[name] ?? [])]);
  const odd = Object.keys(args).filter(k => !known.has(k)).map(k => k.replace(/[^\w.-]/g, '').slice(0, 40) || '(unnamed)');
  if (!odd.length) return null;
  return `Nothing was read or changed: ${name} does not take ${odd.slice(0, 5).join(', ')}. It takes: ${takes.join(', ') || 'no arguments'}. Correct the call; do not answer as if it had been used.`;
}

export const BAD_MONTH = 'Give the month as YYYY-MM, for example 2026-11. Nothing was read, so do not answer with another month.';
