// node --test src/lib/mcpFileParts.test.mjs. The AI Connector's files come back IN the reply (functions/_lib/mcpFileParts.ts):
// an image item or a resource blob, 10 MB parts (a PDF by pages, anything else by bytes), refused over 100 MB, safe
// names with no percent-encoding; and export_excel / get_pdf return the file itself, read as the person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { PDFDocument } from 'pdf-lib';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const F = await import('../../functions/_lib/mcpFileParts.ts');

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const NO_URL = /https?:\/\/|\/api\/|downloadUrl|expiresAt|%/;
const input = over => ({ bytes: new Uint8Array(8), fileName: 'f.bin', mimeType: 'application/octet-stream', uriKind: 'unit', uriId: 'u1', part: 1, callFor: k => `get_file {id: "x", part: ${k}}`, ...over });
const blobOf = r => Buffer.from(r.item.resource.blob, 'base64');
const SAFE = /^[A-Za-z0-9._-]+$/;

async function manyPagePdf(pages, bytesPerPage) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([200, 200]);
    const filler = new TextEncoder().encode(`% page ${i + 1}\n${'%'.padEnd(bytesPerPage, String.fromCharCode(97 + (i % 26)))}\n`);
    page.node.addContentStream(doc.context.register(doc.context.stream(filler)));
  }
  return doc.save();
}

test('a small image is an MCP image item with no URL anywhere', async () => {
  const r = await F.filePart(input({ bytes: PNG, fileName: 'pod.png', mimeType: 'image/png' }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.item, { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' });
  assert.deepEqual(r.meta, { fileName: 'pod.png', mimeType: 'image/png', size: PNG.length, parts: 1, part: 1, partName: 'pod.png', partSize: PNG.length });
  assert.doesNotMatch(JSON.stringify(r), NO_URL);
});

test('a small PDF and a small xlsx are resources carrying their bytes as a blob', async () => {
  const pdf = await manyPagePdf(2, 100);
  const p = await F.filePart(input({ bytes: pdf, fileName: 'Owner statement 2026-11.pdf', mimeType: 'application/pdf' }));
  assert.equal(p.item.type, 'resource');
  assert.deepEqual({ ...p.item.resource, blob: undefined }, { uri: 'conts-file://unit/u1/Owner-statement-2026-11.pdf', mimeType: 'application/pdf', blob: undefined });
  assert.deepEqual(blobOf(p), Buffer.from(pdf));
  const xlsx = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]);
  const x = await F.filePart(input({ bytes: xlsx, fileName: 'Reservations 2026-12-13.xlsx', mimeType: XLSX }));
  assert.equal(x.item.resource.mimeType, XLSX);
  assert.equal(x.meta.fileName, 'Reservations-2026-12-13.xlsx');
  assert.deepEqual(blobOf(x), Buffer.from(xlsx));
  assert.doesNotMatch(JSON.stringify([p, x]), NO_URL);
});

test('a 25 MB PDF of 25 pages is split by pages; every part re-parses on its own and the pages add up', { timeout: 120_000 }, async () => {
  const pdf = await manyPagePdf(25, 1024 * 1024);
  assert.ok(pdf.byteLength > 25 * 1024 * 1024);
  const first = await F.filePart(input({ bytes: pdf, fileName: 'Big report (final).pdf', mimeType: 'application/pdf' }));
  assert.equal(first.ok, true, first.message);
  assert.ok(first.meta.parts >= 3);
  assert.match(first.meta.next, /part: 2\}/);
  let pages = 0;
  for (let k = 1; k <= first.meta.parts; k += 1) {
    const r = k === 1 ? first : await F.filePart(input({ bytes: pdf, fileName: 'Big report (final).pdf', mimeType: 'application/pdf', part: k }));
    const bytes = blobOf(r);
    assert.ok(bytes.length <= F.PART_MAX_BYTES);
    const doc = await PDFDocument.load(bytes);
    pages += doc.getPageCount();
    assert.equal(r.meta.partName, `Big-report-final-pages-${r.meta.pages}-of-25.pdf`);
    assert.match(r.meta.partName, SAFE);
    assert.equal(r.item.resource.uri, `conts-file://unit/u1/${r.meta.partName}`);
    assert.doesNotMatch(JSON.stringify({ ...r, item: { ...r.item, resource: { ...r.item.resource, blob: '' } } }), NO_URL);
  }
  assert.equal(pages, 25);
  const over = await F.filePart(input({ bytes: pdf, fileName: 'big.pdf', mimeType: 'application/pdf', part: first.meta.parts + 1 }));
  assert.equal(over.ok, false); assert.equal(over.status, 400);
});

test('a 25 MB binary (and a PDF pdf-lib cannot read) comes as 10 MB byte parts that join back to the original', async () => {
  const big = new Uint8Array(25 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 1) big[i] = (i * 31) % 253;
  for (const mimeType of ['video/mp4', 'application/pdf']) {
    const parts = [];
    for (let k = 1; k <= 3; k += 1) {
      const r = await F.filePart(input({ bytes: big, fileName: 'walk through.mp4', mimeType, part: k }));
      assert.equal(r.ok, true, r.message);
      assert.equal(r.meta.parts, 3);
      assert.equal(r.meta.partName, `walk-through.mp4.part${k}of3`);
      assert.equal(r.item.resource.mimeType, 'application/octet-stream');
      parts.push(blobOf(r));
    }
    assert.ok(Buffer.concat(parts).equals(Buffer.from(big)), mimeType);
    assert.equal((await F.filePart(input({ bytes: big, mimeType, part: 4 }))).status, 400);
  }
});

test('a file over 100 MB is refused with its name and size, and nothing is sent', async () => {
  const r = await F.filePart(input({ bytes: new Uint8Array(F.FILE_MAX_BYTES + 1), fileName: 'site video.mov', mimeType: 'video/quicktime' }));
  assert.equal(r.ok, false); assert.equal(r.status, 413);
  assert.match(r.message, /^site-video\.mov is 100\.0 MB, over the 100\.0 MB/);
  assert.equal(r.item, undefined);
});

test('a bad part number is refused', async () => {
  for (const bad of [0, -1, 1.5, 'two', NaN]) assert.equal(F.partArg(bad), null, String(bad));
  assert.equal(F.partArg(undefined), 1); assert.equal(F.partArg('3'), 3);
  const r = await F.filePart(input({ part: 2 }));
  assert.equal(r.ok, false); assert.equal(r.status, 400); assert.match(r.message, /has 1 part; part 2 does not exist/);
});

test('names and URIs: letters, digits, "-", "_" and "." only, never percent-encoded', async () => {
  assert.equal(F.safeName('Qi Qi Chong 中文 %20.pdf'), 'Qi-Qi-Chong-20.pdf');
  assert.equal(F.safeName('Qi%20Qi%20Chong.pdf'), 'Qi-20Qi-20Chong.pdf');
  assert.equal(F.safeName('  [a/b] (c)  '), 'a-b-c');
  assert.equal(F.safeName('中文'), 'file');
  assert.equal(F.safeName('..'), 'file');
  assert.equal(F.safeName(''), 'file');
  const r = await F.filePart(input({ bytes: PNG, fileName: 'Qi Qi Chong 中文 %20.pdf', mimeType: 'application/pdf', uriKind: 'owner statement', uriId: 'a/b c' }));
  assert.equal(r.meta.fileName, 'Qi-Qi-Chong-20.pdf');
  assert.equal(r.item.resource.uri, 'conts-file://owner-statement/a-b-c/Qi-Qi-Chong-20.pdf');
  assert.doesNotMatch(JSON.stringify(r.meta) + r.item.resource.uri, /%| /);
});

test('export_excel returns the .xlsx itself; a 403 on the list reads nothing more and returns no file', async () => {
  const { runMoreTool } = await import('../../functions/_lib/mcpMoreTools.ts');
  const reads = [];
  const ctx = deny => ({
    origin: 'https://erp.example', env: {}, id: { user: { id: 'u1' } },
    async read(path, q) {
      reads.push(path);
      if (deny) return { ok: false, status: 403, message: 'Not available to your role.', note: 'no access', target: path };
      return { ok: true, status: 200, value: { data: [{ id: 'u1', propertyName: 'Skyline', unitNumber: 'D25-13' }] }, removed: [], target: path };
    },
  });
  const out = await runMoreTool('export_excel', { list: 'units' }, ctx(false));
  const [txt, file] = out.result.content;
  assert.equal(file.type, 'resource');
  assert.equal(file.resource.mimeType, XLSX);
  assert.match(file.resource.uri, /^conts-file:\/\/export\/units\/Units-\d{4}-\d{2}-\d{2}\.xlsx$/);
  assert.equal(Buffer.from(file.resource.blob, 'base64').subarray(0, 2).toString(), 'PK');
  assert.doesNotMatch(txt.text, NO_URL);
  assert.equal(JSON.parse(txt.text).rows, 1);
  reads.length = 0;
  const no = await runMoreTool('export_excel', { list: 'units' }, ctx(true));
  assert.equal(no.result.isError, true); assert.equal(no.status, 403);
  assert.equal(no.result.content.length, 1);
  assert.deepEqual(reads, ['/api/units']);
  assert.equal((await runMoreTool('export_excel', { list: 'units', part: 0 }, ctx(false))).status, 400);
});
