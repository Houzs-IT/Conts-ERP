/** audit_trail bound to the signed-in person (mcpAuditTrail.ts has the logic): its reads are get_document's
 *  (mcpGetDocumentTools.ts getDocumentDeps: the path gate, an in-process GET as the person, credential fields stripped).
 *  Called from mcpServer.ts callTool, which logs every call. */
import type { Outcome, ToolCtx } from './mcpActionTools';
import { getDocumentDeps } from './mcpGetDocumentTools';
import { runAuditTrail } from './mcpAuditTrail';

export { AUDIT_TRAIL_TOOLS } from './mcpAuditTrail';

/** audit_trail, or null for any other tool. */
export async function runAuditTrailTool(name: string, args: Record<string, unknown>, c: ToolCtx): Promise<Outcome | null> {
  if (name !== 'audit_trail') return null;
  const r = await runAuditTrail(getDocumentDeps(c), args);
  return { result: { content: [{ type: 'text', text: r.text }], ...(r.isError ? { isError: true } : {}) }, status: r.status, note: r.note, target: r.target };
}
