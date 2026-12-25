/**
 * get_document and get_file as AI Connector tools (owner, 12 Dec 2026). The logic is pure in mcpGetDocument.ts; this
 * binds its reads to the signed-in person: every read is mcpServer.ts readValue (path gate, in-process GET as the
 * person, credential fields stripped), a file is the same in-process GET of the page's own file route returning its
 * bytes, and the PDF is get_pdf's statement generator. Files come back IN the reply (mcpFileParts.ts), never as links. Called from mcpServer.ts callTool, which logs every call.
 */
import { classifyPath } from './mcpAccess';
import { MCP_INNER_HEADER, mcpInnerSecret } from './mcpInner';
import { dispatchGet } from './mcpDispatch';
import { BAD_PART, partArg } from './mcpFileParts';
import { renderStatementPdf, seesOf, type Outcome, type ToolCtx } from './mcpActionTools';
import { REPORT_FILES, runGetDocument, runGetFile, runGetReport, type FetchedFile, type GetDocumentDeps, type GetDocumentReply } from './mcpGetDocument';

const RO = { readOnlyHint: true, openWorldHint: false };

export const GET_DOCUMENT_TOOLS = [
  {
    name: 'get_document', title: 'Get a document or record by its number',
    description: 'One record by its exact number, reference or name, as the signed-in person: a reservation (Airbnb / Booking.com / Agoda reference) with its guest invoices and receipts, a guest invoice or receipt number, an owner statement ("<owner name> YYYY-MM", or statement:<id>) WITH its PDF attached, a unit, a maintenance or cleaning job, an expense or utility bill, an owner, a guest, a building, a sales / purchase order or invoice number; or an id from search. Returns the key data, the page link, the document itself where the ERP makes one (an owner statement\'s PDF, a guest invoice or receipt\'s print-ready HTML file) IN the reply, and the LIST of the files its page shows (each with a fileId for get_file). No download links. A document over 10 MB comes in parts: call again with part = 2..N. No near misses: when nothing is named exactly that, the close matches come back with their ids.',
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'string', description: 'The number, reference or name exactly as written on the record, or an id from search (e.g. "unit:abc123").' },
        attachments: { type: 'boolean', description: 'List the record\'s files (default true).' },
        part: { type: 'number', description: 'For a document over 10 MB: which part, 1..N (default 1). The reply says how many parts there are.' },
      },
      required: ['number'], additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: 'get_file', title: 'Get one file of a record',
    description: `ONE file get_document listed (a photo, a receipt, a contract, a job document), by its fileId. Checks the person may still open the record and that the file is on it, then returns the file itself IN the reply: a photo as an image, anything else as an embedded file with its real type. No download link. Also the ERP screens' own exports and print pages, as the person (the screen's own access applies), by id "report:<name>" (or "report:<name>:<record id>") with the screen's filters: ${Object.entries(REPORT_FILES).map(([k, v]) => `report:${k}${v.path.includes(':id') ? ':<id>' : ''} (${v.label}${v.filters.length ? `; filters ${v.filters.join(', ')}` : ''})`).join('; ')}. A file over 10 MB comes in parts: call again with part = 2..N (a PDF is split by pages, each part opens on its own; other files are byte ranges to join in order). Over 100 MB it is refused.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'A fileId from get_document, e.g. "maintenance:abc:doc/def"; or a report, e.g. "report:expenses_report".' },
        filters: { type: 'object', description: 'For a report only: the screen\'s filters, name: value (e.g. {"period": "2026-11"}).', additionalProperties: { type: ['string', 'number', 'boolean'] } },
        part: { type: 'number', description: 'For a file over 10 MB: which part, 1..N (default 1). The reply says how many parts there are.' },
      },
      required: ['id'], additionalProperties: false,
    },
    annotations: RO,
  },
];

/** A file route read in-process as the person (the same headers readValue sends), its status, type and bytes. */
async function fetchFileAs(c: ToolCtx, rawPath: string): Promise<FetchedFile> {
  const d = classifyPath(rawPath);
  if (!d.ok) return { status: 400, contentType: '', body: new Uint8Array() };
  // classifyPath checks the path alone; the query (e.g. ?format=pdf&for=connector) goes along unchanged.
  const qi = rawPath.indexOf('?');
  const query = qi >= 0 ? `?${new URLSearchParams(rawPath.slice(qi + 1).split('#')[0])}` : '';
  const res = await dispatchGet(new Request(c.origin + d.path + query, {
    method: 'GET',
    headers: { authorization: `Bearer ${c.token}`, [MCP_INNER_HEADER]: mcpInnerSecret(), accept: '*/*', 'user-agent': 'Conts AI Connector' },
  }), c.env, c.waitUntil);
  if (res.status !== 200) return { status: res.status, contentType: res.headers.get('content-type') ?? '', body: new Uint8Array() };
  return { status: 200, contentType: res.headers.get('content-type') ?? '', body: new Uint8Array(await res.arrayBuffer()) };
}

export function getDocumentDeps(c: ToolCtx): GetDocumentDeps {
  return {
    origin: c.origin,
    read: async (path, q) => {
      const r = await c.read(path, q);
      return r.ok ? { ok: true, status: r.status, value: r.value } : { ok: false, status: r.status, message: r.message, note: r.note };
    },
    fetchFile: path => fetchFileAs(c, path),
    statementPdf: id => renderStatementPdf(c, id),
    sees: () => seesOf(c),
  };
}

const outcome = (r: GetDocumentReply): Outcome => ({
  result: { content: [{ type: 'text', text: r.text }, ...r.attached], ...(r.isError ? { isError: true } : {}) },
  status: r.status, note: r.note, target: r.target,
});

/** get_document / get_file, or null for any other tool. */
export async function runGetDocumentTool(name: string, args: Record<string, unknown>, c: ToolCtx): Promise<Outcome | null> {
  if (name !== 'get_document' && name !== 'get_file') return null;
  const part = partArg(args.part);
  if (part === null) return { result: { content: [{ type: 'text', text: BAD_PART }], isError: true }, status: 400, note: 'bad part', target: name };
  if (name === 'get_document') return outcome(await runGetDocument(getDocumentDeps(c), String(args.number ?? args.id ?? ''), args.attachments !== false, part));
  const fileId = String(args.id ?? args.fileId ?? '');
  if (fileId.trim().startsWith('report:')) return outcome(await runGetReport(getDocumentDeps(c), fileId, args.filters, part));
  return outcome(await runGetFile(getDocumentDeps(c), fileId, part));
}
