/** Fill rows into one sheet of an Excel 97-2003 (.xls, BIFF8) workbook stream, changing nothing else: every other
 *  sheet, the header rows, colours, fonts, column widths, merged cells, dropdowns and names stay byte for byte as the
 *  template has them (chew, 8 Dec 2026: the bank's bulk payment file must be exactly the bank's own file).
 *  Libraries that write .xls (SheetJS community) drop the formatting, so this edits the records instead:
 *  - the sheet's cell table is rebuilt: rows above `firstRow` kept as they were, the given rows written from `firstRow`
 *    on, each cell in the format of the template's first data row,
 *    and formatted empty cells below the data kept as formatted empty cells;
 *  - new text goes on the end of the shared string table (SST), in CONTINUE records;
 *  - the formats the written cells use lose Excel's quote-prefix flag (see step 6);
 *  - the sheet offsets in BOUNDSHEET, and the absolute offsets in each sheet's INDEX, follow the shifted bytes.
 *  No imports, so node --test can run it. The workbook stream goes in and out of the .xls container with SheetJS CFB. */

type Rec = { type: number; data: Uint8Array };
export type Cell = string | number | null | undefined;

const BOF = 0x0809, EOF = 0x000a, BOUNDSHEET = 0x0085, SST = 0x00fc, CONTINUE = 0x003c;
const XF = 0x00e0, INDEX = 0x020b, DIMENSIONS = 0x0200, ROW = 0x0208, DBCELL = 0x00d7;
const BLANK = 0x0201, MULBLANK = 0x00be, NUMBER = 0x0203, RK = 0x027e, MULRK = 0x00bd, LABELSST = 0x00fd, LABEL = 0x0204;
const FORMULA = 0x0006, STRING = 0x0207, BOOLERR = 0x0205, RSTRING = 0x00d6, SHRFMLA = 0x04bc, ARRAY = 0x0221, TABLE = 0x0236;
const CELLS = new Set([BLANK, MULBLANK, NUMBER, RK, MULRK, LABELSST, LABEL, FORMULA, BOOLERR, RSTRING]);
const MAX = 8224;

const u16 = (d: Uint8Array, o: number) => d[o] | (d[o + 1] << 8);
const u32 = (d: Uint8Array, o: number) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16)) + d[o + 3] * 0x1000000;
const put16 = (d: Uint8Array, o: number, v: number) => { d[o] = v & 255; d[o + 1] = (v >> 8) & 255; };
const put32 = (d: Uint8Array, o: number, v: number) => { d[o] = v & 255; d[o + 1] = (v >>> 8) & 255; d[o + 2] = (v >>> 16) & 255; d[o + 3] = (v >>> 24) & 255; };

function parse(s: Uint8Array): Rec[] {
  const out: Rec[] = [];
  for (let o = 0; o + 4 <= s.length;) {
    const type = u16(s, o), len = u16(s, o + 2);
    out.push({ type, data: s.slice(o + 4, o + 4 + len) });
    o += 4 + len;
  }
  return out;
}
const size = (rs: Rec[]) => rs.reduce((n, r) => n + 4 + r.data.length, 0);
function join(rs: Rec[]): Uint8Array {
  const out = new Uint8Array(size(rs));
  let o = 0;
  for (const r of rs) { put16(out, o, r.type); put16(out, o + 2, r.data.length); out.set(r.data, o + 4); o += 4 + r.data.length; }
  return out;
}
const rec = (type: number, bytes: number[] | Uint8Array): Rec => ({ type, data: bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes) });

/** A string as the SST keeps it: 16-bit length, a flag byte (0: one byte a character, 1: UTF-16), the characters. */
function sstString(s: string): Uint8Array {
  const wide = [...s].some(ch => ch.charCodeAt(0) > 255);
  const out = new Uint8Array(3 + s.length * (wide ? 2 : 1));
  put16(out, 0, s.length); out[2] = wide ? 1 : 0;
  for (let i = 0; i < s.length; i++) { if (wide) put16(out, 3 + i * 2, s.charCodeAt(i)); else out[3 + i] = s.charCodeAt(i); }
  return out;
}

/** The row a cell record is on, and the format (XF) of each of its columns. */
function cellsOf(r: Rec): { row: number; cols: [number, number][] } {
  const d = r.data, row = u16(d, 0);
  if (r.type === MULBLANK) {
    const first = u16(d, 2), last = u16(d, d.length - 2), cols: [number, number][] = [];
    for (let c = first; c <= last; c++) cols.push([c, u16(d, 4 + (c - first) * 2)]);
    return { row, cols };
  }
  if (r.type === MULRK) {
    const first = u16(d, 2), last = u16(d, d.length - 2), cols: [number, number][] = [];
    for (let c = first; c <= last; c++) cols.push([c, u16(d, 4 + (c - first) * 6)]);
    return { row, cols };
  }
  return { row, cols: [[u16(d, 2), u16(d, 4)]] };
}

export interface FillOptions { sheet: string; firstRow: number; rows: Cell[][] }

/** The workbook stream with `rows` written into `sheet` from `firstRow` (0-based: 2 is Excel's row 3). */
export function fillSheet(stream: Uint8Array, { sheet, firstRow, rows }: FillOptions): Uint8Array {
  const all = parse(stream);
  // Substreams: the globals, then one per sheet, each from its BOF to its EOF.
  const subs: Rec[][] = [];
  let cur: Rec[] | null = null;
  for (const r of all) {
    if (r.type === BOF) { cur = []; subs.push(cur); }
    cur?.push(r);
    if (r.type === EOF) cur = null;
  }
  const globals = subs[0];
  const sheetsAt: number[] = [];
  { let o = size(globals); for (const s of subs.slice(1)) { sheetsAt.push(o); o += size(s); } }
  const bounds = globals.filter(r => r.type === BOUNDSHEET);
  const nameOf = (r: Rec) => {
    const d = r.data, n = d[6], wide = d[7] & 1;
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(wide ? u16(d, 8 + i * 2) : d[8 + i]);
    return s;
  };
  const target = bounds.findIndex(b => nameOf(b) === sheet);
  if (target < 0) throw new Error(`The template has no sheet called ${sheet}.`);
  const subOf = bounds.map(b => sheetsAt.indexOf(u32(b.data, 0)) + 1);
  const data = subs[subOf[target]];

  // 1. New text on the end of the SST.
  const sstAt = globals.findIndex(r => r.type === SST);
  if (sstAt < 0) throw new Error('The template has no shared string table.');
  let sstEnd = sstAt + 1;
  while (globals[sstEnd]?.type === CONTINUE) sstEnd++;
  const sst = globals[sstAt].data;
  let unique = u32(sst, 4), total = u32(sst, 0);
  const index = new Map<string, number>();
  const extra: Uint8Array[] = [];
  const isst = (s: string) => {
    total++;
    let n = index.get(s);
    if (n === undefined) { n = unique++; index.set(s, n); extra.push(sstString(s)); }
    return n;
  };

  // 2. The sheet's cell table: what is there now.
  const isTable = (t: number) => t === ROW || t === DBCELL || CELLS.has(t) || t === STRING || t === SHRFMLA || t === ARRAY || t === TABLE;
  const start = data.findIndex(r => isTable(r.type));
  let end = data.length - 1;
  while (end > start && !isTable(data[end].type)) end--;
  const table = start < 0 ? [] : data.slice(start, end + 1);
  const keptRows: Rec[] = [], keptCells: Rec[] = [], xf = new Map<string, number>(), rowRec = new Map<number, Rec>();
  let lastTemplateRow = firstRow - 1;
  for (let i = 0; i < table.length; i++) {
    const r = table[i];
    if (r.type === ROW) {
      const row = u16(r.data, 0);
      rowRec.set(row, r);
      if (row < firstRow) keptRows.push(r);
      continue;
    }
    if (r.type === DBCELL) continue;
    if (CELLS.has(r.type)) {
      const { row, cols } = cellsOf(r);
      if (row < firstRow) {
        keptCells.push(r);
        // A formula's cached text, and a shared formula or array it starts, go with it.
        while (i + 1 < table.length && [STRING, SHRFMLA, ARRAY, TABLE].includes(table[i + 1].type)) keptCells.push(table[++i]);
      } else {
        for (const [c, f] of cols) xf.set(`${row}:${c}`, f);
        lastTemplateRow = Math.max(lastTemplateRow, row);
      }
      continue;
    }
  }

  // 3. The new rows, in the template's format; the template's formatted rows below them stay formatted and empty.
  const width = Math.max(0, ...rows.map(r => r.length));
  const lastRow = Math.max(lastTemplateRow, firstRow + rows.length - 1);
  // Every written row takes the first data row's format, so the lines look alike even where the template's rows
  // differ (leftovers of pasting); a formatted empty row below the data keeps its own.
  const xfAt = (row: number, c: number, filled: boolean) => (filled ? xf.get(`${firstRow}:${c}`) : undefined) ?? xf.get(`${row}:${c}`) ?? xf.get(`${firstRow}:${c}`) ?? 15;
  const newRows: Rec[] = [], newCells: Rec[] = [], usedXf = new Set<number>();
  for (let row = firstRow; row <= lastRow; row++) {
    const values = rows[row - firstRow];
    const cols: number[] = [];
    for (let c = 0; c < Math.max(width, 256); c++) if ((values && c < width) || xf.has(`${row}:${c}`)) cols.push(c);
    if (!cols.length) continue;
    for (const c of cols) {
      const v = values?.[c], f = xfAt(row, c, !!values);
      if (values) usedXf.add(f);
      if (typeof v === 'number' && Number.isFinite(v)) {
        const d = new Uint8Array(14); put16(d, 0, row); put16(d, 2, c); put16(d, 4, f);
        new DataView(d.buffer).setFloat64(6, v, true);
        newCells.push(rec(NUMBER, d));
      } else if (typeof v === 'string' && v !== '') {
        const d = new Uint8Array(10); put16(d, 0, row); put16(d, 2, c); put16(d, 4, f); put32(d, 6, isst(v));
        newCells.push(rec(LABELSST, d));
      } else {
        const d = new Uint8Array(6); put16(d, 0, row); put16(d, 2, c); put16(d, 4, f);
        newCells.push(rec(BLANK, d));
      }
    }
    // The row's own record: the template's for that row, else its first data row's, else a plain one.
    const like = rowRec.get(row) ?? rowRec.get(firstRow);
    const d = like ? like.data.slice() : Uint8Array.from([0, 0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0, 0, 1, 0x0f, 0]);
    put16(d, 0, row); put16(d, 2, cols[0]); put16(d, 4, cols[cols.length - 1] + 1);
    newRows.push(rec(ROW, d));
  }

  // A template row formatted as a whole row (no cells of its own) keeps its row record, so it keeps its shading.
  const written = new Set(newRows.map(r => u16(r.data, 0)));
  for (const [row, r] of rowRec) if (row >= firstRow && !written.has(row)) newRows.push(r);

  // 4. The sheet again: the cell table replaced (rows, then cells, row by row), DIMENSIONS covering it, no INDEX
  //    (Excel rebuilds it; its offsets would be stale).
  const allRows = [...keptRows, ...newRows].sort((a, b) => u16(a.data, 0) - u16(b.data, 0));
  const allCells = [...keptCells, ...newCells];
  const before = start < 0 ? data.slice(0, -1) : data.slice(0, start);
  const after = start < 0 ? data.slice(-1) : data.slice(end + 1);
  const sheetOut = [...before, ...allRows, ...allCells, ...after].filter(r => r.type !== INDEX).map(r => {
    if (r.type !== DIMENSIONS) return r;
    const d = r.data.slice();
    const used = allRows.map(x => u16(x.data, 0));
    put32(d, 0, Math.min(u32(d, 0), ...used)); put32(d, 4, Math.max(u32(d, 4), lastRow + 1));
    put16(d, 10, Math.max(u16(d, 10), width));
    return rec(DIMENSIONS, d);
  });

  // 5. The SST with its new strings in new CONTINUE records (whole strings only, so no string is split), and its
  //    counts updated. EXTSST, Excel's lookup aid for the old strings, still points at them correctly.
  const head = sst.slice(); put32(head, 0, total); put32(head, 4, unique);
  const cont: Rec[] = [];
  let buf: number[] = [];
  for (const s of extra) {
    if (buf.length + s.length > MAX) { cont.push(rec(CONTINUE, buf)); buf = []; }
    buf.push(...s);
  }
  if (buf.length) cont.push(rec(CONTINUE, buf));
  const globalsOut = [...globals.slice(0, sstAt), rec(SST, head), ...globals.slice(sstAt + 1, sstEnd), ...cont, ...globals.slice(sstEnd)];

  // 6. Offsets: every sheet's BOF position in BOUNDSHEET, and each other sheet's INDEX moved by the same amount.
  const sheetsOut = subs.slice(1).map((s, i) => (i + 1 === subOf[target] ? sheetOut : s));
  const newAt: number[] = [];
  { let o = size(globalsOut); for (const s of sheetsOut) { newAt.push(o); o += size(s); } }
  for (let i = 0; i < sheetsOut.length; i++) {
    const delta = newAt[i] - sheetsAt[i];
    if (!delta || i + 1 === subOf[target]) continue;
    sheetsOut[i] = sheetsOut[i].map(r => {
      if (r.type !== INDEX) return r;
      const d = r.data.slice();
      for (let o = 12; o + 4 <= d.length; o += 4) { const v = u32(d, o); if (v) put32(d, o, v + delta); }
      return rec(INDEX, d);
    });
  }
  /* The bank's template marks its account-number column with the quote prefix, so Excel showed every account as
     'D7619496647 (finance, 9 Dec 2026: it may upset the bank's upload). The value is text either way: the prefix
     only tells Excel to keep a number-looking entry as text, so it comes off the formats the written cells use. */
  let xfIndex = -1;
  const out = globalsOut.map(r => {
    if (r.type === XF) {
      xfIndex++;
      if (!usedXf.has(xfIndex) || !(u16(r.data, 4) & 0x08)) return r;
      const d = r.data.slice(); put16(d, 4, u16(d, 4) & ~0x08);
      return rec(XF, d);
    }
    if (r.type !== BOUNDSHEET) return r;
    const k = sheetsAt.indexOf(u32(r.data, 0));
    if (k < 0) return r;
    const d = r.data.slice(); put32(d, 0, newAt[k]);
    return rec(BOUNDSHEET, d);
  });
  return join([...out, ...sheetsOut.flat()]);
}
