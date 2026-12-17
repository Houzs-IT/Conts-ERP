// node --test src/lib/mcpGetDocument.test.mjs. AI Connector get_document + get_file (functions/_lib/mcpGetDocument.ts),
// against a stand-in ERP whose replies have the shapes the real handlers return. `deny` makes a path answer 403 (a role
// without that access), so the tests prove a refused record gives no data and no files, and get_file never serves a
// file the record does not list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const G = await import('../../functions/_lib/mcpGetDocument.ts');

const O = 'https://erp.example';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
const HTML = new TextEncoder().encode('<!doctype html><title>INV-0001</title>');
const NO_URL = /https?:\/\/|\/api\/|downloadUrl|expiresAt|%[0-9A-F]{2}/;

const SEARCH = {
  hma123: [{ kind: 'reservation', id: 'r1', label: 'Ali Baba', ref: 'HMA123', sub: 'Skyline D25-13', checkIn: '2026-11-02', target: '/reservations/bookings?view=all&ref=HMA123&open=r1' }],
  'skyline d25-13': [{ kind: 'unit', id: 'u1', label: 'Skyline D25-13', sub: '2 bedrooms', target: '/properties/units/u1' }],
  'skyline d25': [{ kind: 'unit', id: 'u1', label: 'Skyline D25-13', sub: '2 bedrooms', target: '/properties/units/u1' }],
  'leaking tap': [{ kind: 'maintenance', id: 'm1', label: 'Leaking tap', sub: 'Skyline D25-13', target: '/operations/maintenance?id=m1' }],
  twin: [{ kind: 'guest', id: 'g1', label: 'Twin', sub: 'a@x' }, { kind: 'guest', id: 'g2', label: 'twin', sub: 'b@x' }],
  'so-2611-001': [{ kind: 'sales_order', id: 'SO-2611-001', label: 'SO-2611-001', sub: 'Dream Crafter', target: '/sales/orders?engine=x' }],
  'do-2611-009': [{ kind: 'delivery_order', id: 'e9', label: 'DO-2611-009', sub: 'to Ali', target: '/delivery?engine=y' }],
};

function erp(deny = []) {
  const reads = [];
  const fetched = [];
  const denied = p => deny.some(d => p === d || p.startsWith(d));
  const routes = {
    '/api/reservations/r1': () => ({ id: 'r1', externalRef: 'HMA123', guestName: 'Ali Baba', checkIn: '2026-11-02', checkOut: '2026-11-05', notes: 'x'.repeat(3000),
      documents: [{ id: 'gd1', type: 'invoice', docNo: 'INV-0001', pdf: '/api/guest-documents/gd1/pdf' }] }),
    '/api/units/detail': () => ({ unit: { id: 'u1', propertyName: 'Skyline', unitNumber: 'D25-13', cover: 'data:image/png;base64,AAAA' },
      documents: [{ id: 'd1', name: 'front.jpg', kind: 'photo', mimeType: 'image/jpeg', byteSize: 20480 }, { id: 'd2', name: 'contract.docx', kind: 'contract', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', byteSize: 4096 }, { id: 'd3', name: 'big.mp4', kind: 'video', mimeType: 'video/mp4', byteSize: 16 * 1024 * 1024 }] }),
    '/api/maintenance/issues': () => ({ data: [{ id: 'm1', title: 'Leaking tap', state: 'open' }] }),
    '/api/maintenance/issues/m1/documents': () => ({ data: [{ id: 'd4', fileName: 'before-1.png', mimeType: 'image/png', byteSize: 7 }] }),
    '/api/statements': () => ({ data: [{ id: 's1', ownerName: 'Tan Ah Kow', period: '2026-11' }, { id: 's2', ownerName: 'Tan Ah Kow Jr', period: '2026-11' }] }),
    '/api/statements/s1': () => ({ data: { id: 's1', period: '2026-11', owner: { name: 'Tan Ah Kow' }, lines: [{ description: 'TNB bill', receipt: { id: 'd5', name: 'tnb.pdf' } }, { description: 'again', receipt: { id: 'd5', name: 'tnb.pdf' } }] } }),
    '/api/guest-documents': () => ({ data: [{ id: 'gd1', docNo: 'INV-0001', type: 'invoice', reservationId: 'r1', pdf: '/api/guest-documents/gd1/pdf' }] }),
    '/api/sales-orders': () => ({ data: [{ id: 'SO-2611-001', docNo: 'SO-2611-001', customerName: 'Ali', totalSen: 100000 }] }),
    '/api/expenses/e1': () => ({ id: 'e1', reference: 'TNB-77', incurredOn: '2026-11-03', receiptDocumentId: 'd6' }),
  };
  const files = {
    '/api/documents/d1/download': { status: 200, contentType: 'image/jpeg', body: PNG },
    '/api/documents/d2/download': { status: 200, contentType: 'application/octet-stream', body: new Uint8Array([80, 75, 3, 4]) },
    '/api/documents/d3/download': { status: 200, contentType: 'video/mp4', body: new Uint8Array(16 * 1024 * 1024) },
    '/api/documents/d4/download': { status: 404, contentType: 'application/json', body: new Uint8Array() },
    '/api/documents/d5/download': { status: 200, contentType: 'application/pdf', body: PDF },
    '/api/guest-documents/gd1/pdf?format=pdf&for=connector': { status: 200, contentType: 'application/pdf', body: PDF },
  };
  const deps = {
    origin: O,
    async read(path, q) {
      reads.push({ path, q });
      if (denied(path)) return { ok: false, status: 403, message: 'Not available to your role.', note: 'no access' };
      if (path === '/api/search') return { ok: true, status: 200, value: SEARCH[String(q.q).toLowerCase()] ?? [] };
      const r = routes[path];
      return r ? { ok: true, status: 200, value: r() } : { ok: false, status: 404, message: 'The ERP answered: not found', note: 'not found' };
    },
    async fetchFile(path) {
      fetched.push(path);
      if (denied(path)) return { status: 403, contentType: 'application/json', body: new Uint8Array() };
      return files[path] ?? { status: 404, contentType: '', body: new Uint8Array() };
    },
    async statementPdf(id) {
      if (denied('/api/statements')) return { ok: false, status: 403, message: 'no', note: 'no access' };
      return { ok: true, bytes: PDF, fileName: `Owner statement ${id}.pdf`, mimeType: 'application/pdf' };
    },
  };
  return { deps, reads, fetched };
}

const body = r => JSON.parse(r.text);

test('pickHit: exact number, reference or name only (case and spaces ignored), never a near miss', () => {
  assert.equal(G.pickHit(SEARCH.hma123, 'hma 123').hit.id, 'r1');
  assert.equal(G.pickHit(SEARCH['skyline d25-13'], 'SKYLINE D25-13').hit.id, 'u1');
  const near = G.pickHit(SEARCH['skyline d25'], 'Skyline D25');
  assert.equal(near.hit, null);
  assert.match(near.choices[0], /^unit:u1 /);
  const two = G.pickHit(SEARCH.twin, 'twin');
  assert.equal(two.hit, null); assert.equal(two.exact.length, 2);
  assert.equal(G.pickHit([{ kind: 'notice', id: 'engine', label: 'HMA123' }], 'HMA123').hit, null);
  // A cleaning job is labelled with its unit's name: the unit's name opens the unit (seen on the local demo data).
  assert.equal(G.pickHit([{ kind: 'unit', id: 'u1', label: 'Skyline D25-13' }, { kind: 'cleaning', id: 't1', label: 'Skyline D25-13' }], 'skyline d25-13').hit.id, 'u1');
});

test('digest strips data-URLs, cuts strings over 2000 characters and long lists', () => {
  const d = G.digest({ pic: 'data:image/png;base64,iVBORw0KGgo=', note: 'y'.repeat(2500), rows: Array.from({ length: 40 }, (_, i) => i) });
  assert.equal(d.pic, '[picture left out]');
  assert.ok(d.note.length <= G.MAX_STRING_CHARS + 6 && d.note.endsWith('[cut]'));
  assert.equal(d.rows.length, 31);
  assert.ok(!JSON.stringify(d).includes('base64'));
});

test('get_document: a reservation by reference lists its guest invoice as a file, attaches nothing', async () => {
  const { deps } = erp();
  const r = await G.runGetDocument(deps, 'hma123', true);
  assert.equal(r.isError, false);
  const b = body(r);
  assert.equal(b.type, 'reservation'); assert.equal(b.number, 'HMA123');
  assert.equal(b.page, `${O}/reservations/bookings?view=all&open=r1`);
  assert.deepEqual(b.data.guestDocuments, [{ type: 'Guest invoice', number: 'INV-0001', status: 'issued' }]);
  assert.equal(b.data.documents, undefined);
  assert.ok(b.data.notes.endsWith('[cut]'));
  assert.deepEqual(b.files, [{ fileId: 'reservation:r1:gdoc/gd1', name: 'INV-0001.pdf', mimeType: 'application/pdf', sizeKB: 1 }]);
  assert.equal(r.attached.length, 0);
  const f = await G.runGetFile(deps, 'reservation:r1:gdoc/gd1');
  assert.equal(f.isError, false, f.text);
  assert.deepEqual(f.attached[0].resource, { uri: 'conts-file://reservation/gd1/INV-0001.pdf', mimeType: 'application/pdf', blob: Buffer.from(PDF).toString('base64') });
  assert.doesNotMatch(JSON.stringify(f), NO_URL);
});

test('get_document: an owner statement by "<owner> YYYY-MM" attaches its PDF itself and lists its receipts once', async () => {
  const { deps, fetched } = erp();
  const r = await G.runGetDocument(deps, 'tan ah kow 2026-11', true);
  assert.equal(r.isError, false, r.text);
  const b = body(r);
  assert.equal(b.type, 'owner_statement'); assert.equal(b.number, 'Tan Ah Kow 2026-11');
  assert.deepEqual(b.pdf, { fileName: 'Owner-statement-s1.pdf', mimeType: 'application/pdf', size: PDF.byteLength, parts: 1, part: 1, partName: 'Owner-statement-s1.pdf', partSize: PDF.byteLength, attached: true });
  assert.equal(r.attached.length, 1);
  const res = r.attached[0];
  assert.equal(res.type, 'resource');
  assert.equal(res.resource.mimeType, 'application/pdf');
  assert.equal(res.resource.uri, 'conts-file://statement/s1/Owner-statement-s1.pdf');
  assert.ok(res.resource.blob.startsWith('JVBERi0'));
  assert.deepEqual(b.files, [{ fileId: 'statement:s1:receipt/d5', name: 'tnb.pdf', mimeType: 'application/pdf', sizeKB: 1 }]);
  assert.doesNotMatch(JSON.stringify(b.pdf) + JSON.stringify(r.attached), NO_URL);
  assert.equal((await G.runGetDocument(deps, 'tan ah kow 2026-11', true, 2)).status, 400, 'a small PDF has one part');
  // A receipt whose record keeps no type or size is opened once to measure it (live test, 14 Dec 2026), never attached.
  assert.deepEqual(fetched, ['/api/documents/d5/download']);
});

test('get_document: a unit lists its files with fileIds and attaches none of them', async () => {
  const { deps, fetched } = erp();
  const r = await G.runGetDocument(deps, 'Skyline D25-13', true);
  const b = body(r);
  assert.equal(b.type, 'unit');
  assert.deepEqual(b.files.map(f => f.fileId), ['unit:u1:doc/d1', 'unit:u1:doc/d2', 'unit:u1:doc/d3']);
  assert.deepEqual(b.files[0], { fileId: 'unit:u1:doc/d1', name: 'front.jpg', mimeType: 'image/jpeg', sizeKB: 20 });
  assert.equal(b.data.unit.cover, '[picture left out]');
  assert.equal(r.attached.length, 0);
  assert.equal(fetched.length, 0);
  const noFiles = body(await G.runGetDocument(deps, 'Skyline D25-13', false));
  assert.equal(typeof noFiles.files, 'string');
});

test('get_document: a near miss or several exact matches pick nothing', async () => {
  const { deps } = erp();
  const near = await G.runGetDocument(deps, 'Skyline D25', true);
  assert.equal(near.isError, true); assert.equal(near.status, 404);
  assert.match(near.text, /unit:u1/);
  const two = await G.runGetDocument(deps, 'twin', true);
  assert.equal(two.status, 409); assert.match(two.text, /guest:g1.*guest:g2/);
});

test('file lists never answer a type or size of null', async () => {
  const refs = [
    { key: 'receipt/x', name: 'scan.JPG', mimeType: null, size: null, path: '/missing' },
    { key: 'receipt/y', name: 'bill', mimeType: null, size: null, path: '/ok' },
  ];
  await G.fillFileMeta({ fetchFile: async p => (p === '/ok' ? { status: 200, contentType: 'application/pdf; x=1', body: new Uint8Array(3000) } : { status: 404, contentType: '', body: new Uint8Array() }) }, refs);
  assert.deepEqual(refs.map(r => [r.mimeType, r.size]), [['image/jpeg', null], ['application/pdf', 3000]]);
  assert.equal(G.mimeFromName('a.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
});

test('get_document: a guest invoice number, and a supply chain number', async () => {
  const { deps } = erp();
  const inv = body(await G.runGetDocument(deps, 'inv-0001', true));
  const invR = await G.runGetDocument(deps, 'inv-0001', true);
  assert.equal(inv.type, 'guest_invoice'); assert.equal(inv.page, `${O}/reservations/bookings?view=all&open=r1`);
  assert.equal(inv.pdf.fileName, 'INV-0001.pdf'); assert.match(inv.notes[0], /PDF files: the issued document/);
  assert.equal(invR.attached[0].resource.mimeType, 'application/pdf');
  assert.ok(!JSON.stringify(inv.data).includes('/api/'));
  const denied = await G.runGetDocument(erp(['/api/guest-documents/gd1/pdf']).deps, 'inv-0001', true);
  assert.equal(denied.isError, true); assert.equal(denied.status, 403); assert.equal(denied.attached.length, 0);
  const so = body(await G.runGetDocument(deps, 'SO-2611-001', true));
  assert.equal(so.type, 'sales_order'); assert.equal(so.data.customerName, 'Ali'); assert.equal(so.page, `${O}/sales/orders?engine=x`);
  const dlv = body(await G.runGetDocument(deps, 'DO-2611-009', true));
  assert.equal(dlv.type, 'delivery_order'); assert.equal(dlv.data.label, 'DO-2611-009');
});

test('get_document: a record the person cannot open gives no data and no files', async () => {
  const { deps } = erp(['/api/units/detail']);
  const r = await G.runGetDocument(deps, 'Skyline D25-13', true);
  assert.equal(r.isError, true); assert.equal(r.status, 403);
  assert.ok(!r.text.includes('front.jpg') && !r.text.includes('fileId'));
  assert.equal(r.attached.length, 0);
  const st = await G.runGetDocument(erp(['/api/statements']).deps, 'Tan Ah Kow 2026-11', true);
  assert.equal(st.isError, true); assert.equal(st.attached.length, 0);
  const files = body(await G.runGetDocument(erp(['/api/maintenance/issues/m1/documents']).deps, 'Leaking tap', true));
  assert.deepEqual(files.files, []); assert.match(files.filesError, /cannot open/);
});

test('get_file: an image comes back as an image item, other files as a resource blob with their real type, no link', async () => {
  const { deps } = erp();
  const img = await G.runGetFile(deps, 'unit:u1:doc/d1');
  assert.equal(img.isError, false);
  assert.deepEqual(img.attached[0], { type: 'image', data: Buffer.from(PNG).toString('base64'), mimeType: 'image/jpeg' });
  assert.equal(body(img).fileName, 'front.jpg');
  assert.doesNotMatch(JSON.stringify(img), NO_URL);
  const doc = await G.runGetFile(deps, 'unit:u1:doc/d2');
  assert.equal(doc.attached[0].type, 'resource');
  assert.equal(doc.attached[0].resource.mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(doc.attached[0].resource.uri, 'conts-file://unit/d2/contract.docx');
  const pdf = await G.runGetFile(deps, 'statement:s1:receipt/d5');
  assert.equal(pdf.attached[0].resource.mimeType, 'application/pdf');
  assert.ok(pdf.attached[0].resource.blob.startsWith('JVBERi0'));
  assert.doesNotMatch(JSON.stringify([doc, pdf]), NO_URL);
});

test('get_file: a 16 MB video comes in two byte parts that join back; part 3 is refused', async () => {
  const { deps } = erp();
  const one = await G.runGetFile(deps, 'unit:u1:doc/d3');
  assert.equal(one.isError, false, one.text);
  const b = body(one);
  assert.equal(b.parts, 2); assert.equal(b.partName, 'big.mp4.part1of2'); assert.match(b.next, /get_file \{id: "unit:u1:doc\/d3", part: 2\}/);
  const two = await G.runGetFile(deps, 'unit:u1:doc/d3', 2);
  const joined = Buffer.concat([one, two].map(r => Buffer.from(r.attached[0].resource.blob, 'base64')));
  assert.equal(joined.length, 16 * 1024 * 1024);
  assert.equal((await G.runGetFile(deps, 'unit:u1:doc/d3', 3)).status, 400);
  assert.doesNotMatch(JSON.stringify(one), NO_URL);
});

test('get_file: the file route answering 403 returns nothing of the file', async () => {
  const { deps, fetched } = erp(['/api/documents/d1/download']);
  const r = await G.runGetFile(deps, 'unit:u1:doc/d1');
  assert.equal(r.isError, true); assert.equal(r.status, 403); assert.equal(r.attached.length, 0);
  assert.deepEqual(fetched, ['/api/documents/d1/download']);
  assert.doesNotMatch(r.text, /base64|front\.jpg/);
});

test('get_file: the record read refused is a refusal, and the file is never fetched', async () => {
  const { deps, fetched } = erp(['/api/units/detail']);
  const r = await G.runGetFile(deps, 'unit:u1:doc/d1');
  assert.equal(r.isError, true); assert.equal(r.status, 403);
  assert.equal(fetched.length, 0); assert.equal(r.attached.length, 0);
});

test('get_file: an id not on the record\'s list is refused without fetching; a malformed id too', async () => {
  const { deps, fetched } = erp();
  const r = await G.runGetFile(deps, 'unit:u1:doc/d5');
  assert.equal(r.isError, true); assert.equal(r.status, 404); assert.equal(r.note, 'not listed');
  const other = await G.runGetFile(deps, 'maintenance:m1:doc/d1');
  assert.equal(other.isError, true); assert.equal(other.note, 'not listed');
  for (const bad of ['d1', 'unit:u1', 'unit:u1:../x', 'unit:u 1:doc/d1', '/api/documents/d1/download']) {
    assert.equal((await G.runGetFile(deps, bad)).status, 400, bad);
  }
  assert.equal(fetched.length, 0);
});

test('get_file: the ERP refusing the file itself (its own mayOpen) passes through', async () => {
  const { deps } = erp();
  const r = await G.runGetFile(deps, 'maintenance:m1:doc/d4');
  assert.equal(r.isError, true); assert.equal(r.status, 404); assert.equal(r.attached.length, 0);
});

test('get_file: an expense receipt; a file id parses only in the shape get_document makes', async () => {
  const { deps, fetched } = erp();
  const r = await G.runGetFile(deps, 'expense:e1:receipt/d6');
  assert.equal(r.isError, true);
  assert.deepEqual(fetched, ['/api/documents/d6/download']);
  assert.deepEqual(G.parseFileId('bill:e1:receipt/d6'), { kind: 'bill', id: 'e1', key: 'receipt/d6' });
  assert.equal(G.parseFileId('bill:e1:receipt'), null);
});

test('independent review of #1714: text files are scrubbed whole before parts, other files pass as they are', () => {
  const link = 'https://os.theconts.com/reset-password?token=abc';
  for (const [mime, name] of [['text/plain', 'a.txt'], ['message/rfc822', 'a.eml'], ['text/html', 'a.html'], ['text/csv', 'a.csv'], ['application/json', 'a.json'],
    ['application/xml', 'a.xml'], ['text/markdown', 'a.md'], ['image/svg+xml', 'a.svg'], ['application/octet-stream', 'mail.eml']]) {
    const out = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(`Hi, ${link} bye`), mime, name));
    assert.ok(!out.includes('token=abc'), `${mime} ${name}: ${out}`);
  }
  const json = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(JSON.stringify({ code: '1', hasCode: true, kind: 'smartlock_pin' })), 'application/json', 'x.json'));
  assert.ok(!json.includes('"code"'), json);
  assert.equal(G.scrubTextFile(PDF, 'application/pdf', 'a.pdf'), PDF);
  assert.equal(G.scrubTextFile(PNG, 'image/png', 'a.png'), PNG);
  const clean = new TextEncoder().encode('nothing to see');
  assert.equal(G.scrubTextFile(clean, 'text/plain', 'a.txt'), clean);
});

test('re-review of #1714: an email has its base64 and quoted-printable text parts decoded, scrubbed and returned decoded', () => {
  const b64 = btoa('Reset here: https://os.theconts.com/reset-password?token=abc\r\n');
  const qp = 'Open https://x.com/invite?id=3D1 =\r\nnow, caf=C3=A9\r\n';
  const eml = [
    'From: a@example.com', 'Subject: hi', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="BOUND"', '',
    '--BOUND', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64, '',
    '--BOUND', 'Content-Type: text/html; charset="utf-8"', 'Content-Transfer-Encoding: quoted-printable', '', qp,
    '--BOUND', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', '', 'iVBORw0KGgo=', '',
    '--BOUND--', '',
  ].join('\r\n');
  const out = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(eml), 'message/rfc822', 'mail.eml'));
  assert.ok(!out.includes('token=abc') && !out.includes(b64), out);
  assert.ok(!out.includes('x.com/invite'), out);
  assert.ok(out.includes('(link withheld)'));
  assert.ok(out.includes('café'), out);
  assert.ok(out.includes('Content-Transfer-Encoding: 8bit'));
  assert.ok(out.includes('iVBORw0KGgo='), 'a binary part stays as it is');
  assert.ok(out.includes('--BOUND--'));
  // An email with nothing to take out comes back byte for byte.
  const plain = new TextEncoder().encode(['Content-Type: text/plain', 'Content-Transfer-Encoding: base64', '', btoa('hello'), ''].join('\r\n'));
  assert.equal(G.scrubTextFile(plain, 'message/rfc822', 'a.eml'), plain);
});

test('re-review of #1714: UTF-16 text (by its byte order mark) is scrubbed and stays UTF-16', () => {
  const enc = (t, le) => { const o = [le ? 0xff : 0xfe, le ? 0xfe : 0xff]; for (const ch of t) { const c = ch.charCodeAt(0); o.push(...(le ? [c & 255, c >> 8] : [c >> 8, c & 255])); } return new Uint8Array(o); };
  for (const le of [true, false]) {
    const out = G.scrubTextFile(enc('See https://x.com/reset-password?token=abc ok', le), 'text/plain', 'a.txt');
    assert.deepEqual([out[0], out[1]], le ? [0xff, 0xfe] : [0xfe, 0xff]);
    const text = new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(out);
    assert.equal(text, 'See (link withheld) ok');
  }
});

test('re-review @3c50c464: text parts by file name, every message of an mbox, UTF-16 without a byte order mark, and the size cap', () => {
  const link = 'https://os.theconts.com/reset-password?token=abc';
  // a text attachment sent as application/octet-stream, picked by its file name
  const eml = ['Content-Type: multipart/mixed; boundary=B', '', '--B', 'Content-Type: application/octet-stream; name="notes.txt"',
    'Content-Disposition: attachment; filename="notes.txt"', 'Content-Transfer-Encoding: base64', '', btoa(`see ${link}`), '--B--', ''].join('\r\n');
  const e = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(eml), 'message/rfc822', 'a.eml'));
  assert.ok(!e.includes('token=abc') && e.includes('(link withheld)'), e);
  // mbox: two messages, the second base64
  const mbox = ['From a@x Mon Dec 14 10:00:00 2026', 'Subject: one', '', `plain ${link}`, '',
    'From b@x Mon Dec 14 11:00:00 2026', 'Subject: two', 'Content-Type: text/plain', 'Content-Transfer-Encoding: base64', '', btoa(`second https://x.com/invite/zz`), ''].join('\n');
  const m = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(mbox), 'application/octet-stream', 'box.mbox'));
  assert.ok(!m.includes('token=abc') && !m.includes('x.com/invite'), m);
  assert.equal((m.match(/\(link withheld\)/g) ?? []).length, 2, m);
  assert.ok(m.includes('From b@x Mon Dec 14 11:00:00 2026'));
  // UTF-16 with no byte order mark, found by its NULs
  for (const le of [true, false]) {
    const t = `See ${link} ok`;
    const b = new Uint8Array(t.length * 2);
    for (let i = 0; i < t.length; i++) { b[i * 2 + (le ? 0 : 1)] = t.charCodeAt(i); }
    assert.deepEqual(G.utf16(b), { enc: le ? 'utf-16le' : 'utf-16be', bom: false });
    const out = G.scrubTextFile(b, 'text/plain', 'a.txt');
    assert.equal(new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(out), 'See (link withheld) ok');
  }
  assert.equal(G.utf16(new TextEncoder().encode('plain ascii text')), null);
  // over the cap: refused (null), never passed on unchecked
  const huge = new Uint8Array(5_000_001).fill(0x61);
  assert.equal(G.scrubTextFile(huge, 'text/plain', 'big.txt'), null);
  assert.equal(G.scrubTextFile(huge, 'application/pdf', 'big.pdf'), huge);
});

test('scrub limits: base64 and quoted-printable decode straight to bytes, non-ASCII included', () => {
  const body = 'café 東京 https://x.com/reset-password?token=abc 😀 end';
  const b64 = Buffer.from(body).toString('base64').replace(/(.{20})/g, '$1\r\n');
  const qp = 'caf=C3=A9 =E6=9D=B1=E4=BA=AC https://x.com/reset-password?tok=\r\nen=3Dabc =F0=9F=98=80 end';
  for (const [cte, b] of [['base64', b64], ['quoted-printable', qp]]) {
    const eml = `Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${cte}\r\n\r\n${b}\r\n`;
    const out = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(eml), 'message/rfc822', 'a.eml'));
    assert.ok(out.includes('café 東京 (link withheld) 😀 end'), `${cte}: ${out}`);
  }
});

test('scrub limits (re-review S2): base64 is read by RFC 2045, and an irregular body is never passed through encoded', () => {
  const link = 'reset https://x.com/reset-password?token=abc now';
  const enc = (s) => Buffer.from(s).toString('base64');
  const urlSafe = (s) => enc(s).replace(/\+/g, '-').replace(/\//g, '_');
  const bodies = {
    'stray !': enc(link).slice(0, 8) + '!' + enc(link).slice(8),
    'URL-safe': urlSafe('>>>?' + link + '???>>>'),
    'after a padded chunk': enc('hi') + '\r\n' + enc(link),
    '== in the middle': enc('a') + enc(link),
  };
  for (const [what, b] of Object.entries(bodies)) {
    const eml = `Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b}\r\n`;
    const out = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(eml), 'message/rfc822', 'a.eml'));
    assert.ok(out.includes('(link withheld)') && !out.includes('token=abc') && !out.includes(b), `${what}: ${out}`);
  }
  // A quantum of one character holds no byte: the part's body is withheld.
  const eml = `Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\nQ=${enc(link)}\r\n`;
  const out = new TextDecoder().decode(G.scrubTextFile(new TextEncoder().encode(eml), 'message/rfc822', 'a.eml'));
  assert.ok(out.includes(G.PART_WITHHELD) && !out.includes('token=abc') && !out.includes(enc(link)), out);
});
