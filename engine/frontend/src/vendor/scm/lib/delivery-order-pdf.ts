import { noteRenderedFrom } from '../../../lib/printedPdfArchive';
import { formatPhone } from '@2990s/shared/phone';
import {
  COMPANY,
  deliverPdf,
  ensurePdfCjkFont,
  fmtDocDate,
  letterheadLines,
  safeName,
  type PdfAction,
} from './pdf-common';
import {
  getBrandingCompanyCode,
  getBrandingLogoCache,
  HOUZS_COMPANY_CODE,
  type BrandingLogo,
} from '../../../lib/branding';
import { DO_SIZE as S, DO_THEME as T, SANS, pt, type Rgb } from './delivery-order-theme';
import { docVariantLine, loadCustomerFabricMaps } from './supplier-doc-data';
import { stripBookText } from './book-text';
import { drawQrIntoPdf } from './pdf-qr';
import { drawDocLetterheadAt } from '../../../lib/renovation/renovation-doc-theme';
import { brandPrintFor, type BrandPrint } from '../../../lib/renovation/brand-print';
import { warehouseLine } from './warehouse-print';
import {
  appendPhotoMarker,
  blobToSquarePdfImage,
  buildPhotoGroups,
  collectPhotoImages,
  drawItemPhotosBlock,
  fetchLinePhotoForPdf,
  photoKeyOwners,
  photoKeysOf,
  type PdfPhotoImage,
} from './pdf-item-photos';
import { isAttachmentKey, loadDocPdfPhotos } from './pdf-doc-photos';
import { ROW_PHOTO_PX, loadRowSkuPhotos, rowSkuPhotoHooks } from './pdf-row-sku-photos';
import { fetchDoItemPhotoBlob } from './sales-order-queries';
import { renoDetailRows, renoLineNote, type RenoDocInfo } from './renovation-doc-print';
import { CONTS_LINES_BY_NAME } from '../../../conts/flowRules';
import { publicLinkOrigin } from '../../../conts/embed';

type DoHeader = {
  id?: string | null;
  do_number: string;
  status: string;
  /* The PUBLIC scan token (64 hex), stamped by armDoScanToken. Not a row id:
     the QR encodes /d/<token>, which opens with no login, because a driver has
     no account (owner: 「就跟hookka一样」). Absent = print no QR. */
  scanToken?: string | null;
  do_date: string;
  so_doc_no: string | null;
  warehouse_id?: string | null;
  debtor_code: string | null;
  debtor_name: string;
  expected_delivery_at: string | null;
  dispatched_at: string | null;
  signed_at: string | null;
  delivered_at: string | null;
  driver_name: string | null;
  vehicle: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
  phone: string | null;
  notes: string | null;
  m3_total_milli: number | null;
  po_doc_no?: string | null;
  customer_so_no?: string | null;
  ref?: string | null;
  salesperson?: string | null;
};

type DoItem = {
  id?: string | null;
  item_code: string;
  description: string | null;
  qty: number;
  m3_milli: number | null;
  unit_price_sen: number;
  item_group?: string | null;
  variants?: Record<string, unknown> | null;
  source_pos?: string[] | null;
  racks?: string[] | null;
  photo_urls?: string[] | null;
};

type Doc = import('jspdf').jsPDF;

export const DO_PAGE_FORMAT = 'a4';
const PAGE_W = 210;
const PAGE_H = 297;
const M = 14;                       // left / right / top padding
const PAD_BOTTOM = 12;
const CONTENT_W = PAGE_W - M * 2;

const EM_DASH = '—';

const LINE = 1.4;

const BASELINE_DROP = 0.78;
const baselineOf = (topMm: number, sizePt: number): number => topMm + pt(sizePt) * BASELINE_DROP;

const setInk = (doc: Doc, rgb: Rgb): void => { doc.setTextColor(rgb[0], rgb[1], rgb[2]); };
const setStroke = (doc: Doc, rgb: Rgb): void => { doc.setDrawColor(rgb[0], rgb[1], rgb[2]); };

const RULE_THIN = 0.25;
const RULE_HEAVY = 0.6;

const rule = (doc: Doc, x1: number, y: number, x2: number, widthMm: number): void => {
  setStroke(doc, T.line);
  doc.setLineWidth(widthMm);
  doc.line(x1, y, x2, y);
};

const font = (doc: Doc, sizePt: number, style: 'normal' | 'bold' = 'normal'): void => {
  doc.setFont(SANS, style);
  doc.setFontSize(sizePt);
};

function drawDoHeader(
  doc: Doc,
  header: DoHeader,
  opts: { docTitle: string; logo?: BrandingLogo | null; brand?: BrandPrint | null },
): number {
  const QR = 14;
  const QR_BOX = 20;
  const QR_GAP = 6;
  const withQr = Boolean(header.scanToken && typeof window !== 'undefined');
  const head = drawDocLetterheadAt(doc, {
    title: opts.docTitle.toUpperCase(),
    name: opts.brand?.name ?? COMPANY.shortName,
    logo: opts.logo ?? opts.brand?.logo ?? getBrandingLogoCache(),
    lines: opts.brand?.lines.length ? opts.brand.lines : letterheadLines({ phone: COMPANY.csPhone || COMPANY.phone, email: COMPANY.csEmail || COMPANY.email }),
    meta: [{ label: 'No. :', value: header.do_number }, { label: 'Issued', value: fmtDocDate(header.do_date) }],
    margin: M,
    reserve: withQr ? QR_BOX + QR_GAP : 0,
    rule: false,
  });
  let bottom = head.bottom;

  /* THE SCAN QR opens the PUBLIC page (2026-08-26): the driver has no account, and the token in it is the only
     credential. It is scanned at each step of the loading ladder, hence the caption. It sits beside the number column,
     in the space the letterhead kept for it, so it adds no height. */
  if (withQr && header.scanToken) {
    const x = head.columnLeft;
    const top = head.columnTop;
    const url = `${publicLinkOrigin()}/d/${encodeURIComponent(header.scanToken)}`;
    const drawn = drawQrIntoPdf(doc, url, x, top, QR);
    font(doc, S.footer, 'bold');
    setInk(doc, T.ink);
    const labelBaseline = baselineOf(top + Math.max(drawn, QR) + 1, S.footer);
    doc.text('SCAN AT EACH STEP', x, labelBaseline);
    bottom = Math.max(bottom, labelBaseline + 1);
  }

  const ruleY = bottom + 1;
  rule(doc, M, ruleY, PAGE_W - M, RULE_HEAVY);
  return ruleY;
}

function drawCaption(doc: Doc, text: string, x: number, top: number): number {
  font(doc, S.caption, 'bold');
  setInk(doc, T.ink);
  doc.text(text.toUpperCase(), x, baselineOf(top, S.caption));
  return top + pt(S.caption) + 3;
}

function drawInfoPanel(doc: Doc, top: number, header: DoHeader, reno?: RenoDocInfo | null, shipFrom?: string | null): number {
  const PAD_X = 5;
  const PAD_Y = 3;
  const GAP = 8;
  const innerW = CONTENT_W - PAD_X * 2;
  const colW = (innerW - GAP) / 2;
  const leftX = M + PAD_X;
  const rightX = leftX + colW + GAP;
  const contentTop = top + PAD_Y;

  const address = [
    header.address1,
    header.address2,
    [header.postcode, header.city, header.state]
      .map((s) => (typeof s === 'string' ? s.trim() : ''))
      .filter(Boolean)
      .join(' '),
  ]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .join(', ');

  const drawLeft = (draw: boolean): number => {
    let y = draw ? drawCaption(doc, 'Deliver To', leftX, contentTop) : contentTop + pt(S.caption) + 3;

    font(doc, S.customer, 'bold');
    const nameLines = doc.splitTextToSize(
      `Customer :  ${header.debtor_name || EM_DASH}`,
      colW,
    ) as string[];
    for (const line of nameLines) {
      y += pt(S.customer) * 1.2;
      if (draw) { setInk(doc, T.ink); doc.text(line, leftX, y); }
    }

    font(doc, S.body);
    const addrLines = doc.splitTextToSize(address || EM_DASH, Math.min(78, colW)) as string[];
    y += 2.5 + pt(S.body);
    if (draw) doc.text('Address:', leftX, y);
    for (const line of addrLines) {
      y += pt(S.body * LINE);
      if (draw) doc.text(line, leftX, y);
    }

    y += 2 + pt(S.body);
    if (draw) {
      const tel = header.phone ? formatPhone(header.phone) : EM_DASH;
      font(doc, S.body);
      doc.text('Tel :', leftX, y);
      const labelW = doc.getTextWidth('Tel :') + 1.6;
      font(doc, S.body, 'bold');
      doc.text(tel, leftX + labelW, y);
    }

    const note = (header.notes || '').trim();
    if (note) {
      font(doc, S.body);
      const noteLines = doc.splitTextToSize(note, Math.min(78, colW)) as string[];
      y += 2.5 + pt(S.body);
      if (draw) doc.text('Remarks:', leftX, y);
      for (const line of noteLines) {
        y += pt(S.body * LINE);
        if (draw) doc.text(line, leftX, y);
      }
    }
    return y;
  };

  const LABEL_W = 30;
  const ROW_GAP = 2.2;
  const isHouzs = getBrandingCompanyCode() === HOUZS_COMPANY_CODE;
  const customerRef = header.po_doc_no || header.customer_so_no || header.ref || null;
  const soRows = isHouzs
    ? [
        { label: 'SO No', value: header.so_doc_no, bold: true },
        { label: 'Ref No.', value: customerRef },
      ]
    : [{ label: 'SO Ref', value: header.so_doc_no, bold: true }];

  const rows: Array<{ label: string; value: string | null; bold?: boolean }> = [
    ...soRows,
    ...renoDetailRows(reno, { short: true }).filter((r): r is [string, string] => !!r[1]).map(([label, value]) => ({ label, value })),
    ...(header.salesperson && header.salesperson.trim()
      ? [{ label: 'Salesperson', value: header.salesperson.trim() }]
      : []),
    { label: 'Issued Date', value: fmtDocDate(header.do_date) },
    {
      label: 'Delivery Date',
      value: header.expected_delivery_at ? fmtDocDate(header.expected_delivery_at) : null,
    },
    ...(header.driver_name ? [{ label: 'Driver', value: header.driver_name }] : []),
    ...(header.vehicle ? [{ label: 'Vehicle', value: header.vehicle }] : []),
    ...(shipFrom ? [{ label: 'Ship From', value: shipFrom }] : []),
  ];

  const drawRight = (draw: boolean): number => {
    let y = draw ? drawCaption(doc, 'Delivery Details', rightX, contentTop) : contentTop + pt(S.caption) + 3;
    for (const row of rows) {
      const value = row.value || EM_DASH;
      font(doc, S.body, row.bold ? 'bold' : 'normal');
      const lines = doc.splitTextToSize(value, colW - LABEL_W - 4) as string[];
      y += ROW_GAP + pt(S.body);
      if (draw) {
        font(doc, S.body);
        doc.text(row.label, rightX, y);
        font(doc, S.body, row.bold ? 'bold' : 'normal');
        lines.forEach((line, i) => doc.text(line, rightX + LABEL_W + 4, y + i * pt(S.body) * LINE));
      }
      y += (lines.length - 1) * pt(S.body) * LINE;
    }
    return y;
  };

  const bottom = Math.max(drawLeft(false), drawRight(false)) + PAD_Y;
  const panelH = bottom - top;

  setStroke(doc, T.line);
  doc.setLineWidth(RULE_THIN);
  doc.rect(M, top, CONTENT_W, panelH, 'S');

  drawLeft(true);
  drawRight(true);
  return top + panelH;
}

const FOOTER_RULE_Y = PAGE_H - PAD_BOTTOM - 6;
const SIG_BOX_H = 8;
const SIG_FIELD_ROW = pt(S.sigField) + 3.6;
const SIG_TITLE_TOP = FOOTER_RULE_Y - 6 - SIG_FIELD_ROW * 2 - 2 - pt(S.sigTitle) - 2.5;
const SIG_BOX_TOP = SIG_TITLE_TOP - SIG_BOX_H;
const CLOSING_TOP = SIG_BOX_TOP - 4;

function drawClosing(doc: Doc, header: DoHeader, pageOf: { page: number; total: number }): void {
  const colW = (CONTENT_W - 10) / 2;
  const blocks: Array<{ x: number; title: string }> = [
    { x: M, title: 'Customer Acknowledged Receipt' },
    { x: M + colW + 10, title: `${COMPANY.name} — Driver Signature` },
  ];

  for (const block of blocks) {
    rule(doc, block.x, SIG_BOX_TOP + SIG_BOX_H, block.x + colW, RULE_THIN);

    font(doc, S.sigTitle, 'bold');
    setInk(doc, T.ink);
    const titleLines = doc.splitTextToSize(block.title, colW) as string[];
    doc.text(titleLines[0]!, block.x, baselineOf(SIG_TITLE_TOP + 2.5, S.sigTitle));

    font(doc, S.sigField);
    let y = SIG_TITLE_TOP + 2.5 + pt(S.sigTitle) + 2;
    for (const label of ['Name', 'Date']) {
      const baseline = baselineOf(y, S.sigField);
      doc.text(label, block.x, baseline);
      const labelW = doc.getTextWidth('Date') + 3;
      rule(doc, block.x + labelW, baseline + 0.8, block.x + colW, RULE_THIN);
      y += SIG_FIELD_ROW;
    }
  }

  rule(doc, M, FOOTER_RULE_Y, PAGE_W - M, RULE_THIN);
  const footBaseline = baselineOf(FOOTER_RULE_Y + 3, S.footer);
  font(doc, S.footer);
  setInk(doc, T.ink);
  doc.text(
    'By signing above, the customer confirms receipt of the items listed in good order and condition.',
    M,
    footBaseline,
  );
  doc.text(`${header.do_number} · Page : ${pageOf.page} of ${pageOf.total}`, PAGE_W - M, footBaseline, { align: 'right' });
}

function drawFooterOnly(doc: Doc, header: DoHeader, pageOf: { page: number; total: number }): void {
  rule(doc, M, FOOTER_RULE_Y, PAGE_W - M, RULE_THIN);
  const footBaseline = baselineOf(FOOTER_RULE_Y + 3, S.footer);
  font(doc, S.footer);
  setInk(doc, T.ink);
  if (!CONTS_LINES_BY_NAME) doc.text(`${COMPANY.portalLabel} · ${fmtDocDate(header.do_date)}`, M, footBaseline);
  doc.text(`${header.do_number} · Page : ${pageOf.page} of ${pageOf.total}`, PAGE_W - M, footBaseline, { align: 'right' });
}

export async function renderDeliveryOrderInto(
  doc: Doc,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  autoTable: any,
  header: DoHeader,
  items: DoItem[],
  opts?: {
    docTitle?: string;
    docNoLabel?: string;
    showPicking?: boolean;
    logo?: BrandingLogo | null;
    renovation?: RenoDocInfo | null;
  },
): Promise<void> {
  await ensurePdfCjkFont(doc, [header, items]);

  const showPicking = opts?.showPicking !== false;
  const startPage = doc.getNumberOfPages();

  const doId = header.id ?? null;
  const attached = await loadDocPdfPhotos('delivery_order', doId);
  const keysOf = (it: DoItem): string[] => [...photoKeysOf(it.photo_urls), ...attached.lineKeys(it.id)];
  const photoGroups = doId
    ? [
        ...buildPhotoGroups(items.map((it) => ({
          code: it.item_code,
          photoKeys: keysOf(it),
        }))),
        ...attached.documentGroups,
      ]
    : [];
  const photoOwners = photoKeyOwners(
    items.flatMap((it) => (it.id ? [{ id: it.id, photoKeys: photoKeysOf(it.photo_urls) }] : [])),
  );
  const photoImages: Map<string, PdfPhotoImage> = doId && photoGroups.length > 0
    ? await collectPhotoImages(
        photoGroups,
        (key) => {
          if (isAttachmentKey(key)) return attached.readBlob(key);
          const ownerId = photoOwners.get(key);
          if (!ownerId) return Promise.reject(new Error('photo_owner_missing'));
          return fetchLinePhotoForPdf((k) => fetchDoItemPhotoBlob(doId, ownerId, k), key);
        },
        blobToSquarePdfImage,
      )
    : new Map<string, PdfPhotoImage>();
  const rowSkuPhotos = await loadRowSkuPhotos(
    items.map((it) => it.item_code),
    (blob) => blobToSquarePdfImage(blob, ROW_PHOTO_PX),
  );

  const ruleY = drawDoHeader(doc, header, {
    docTitle: opts?.docTitle ?? 'DELIVERY ORDER',
    logo: opts?.logo,
    brand: await brandPrintFor((header as { branding?: string | null }).branding),
  });
  const panelBottom = drawInfoPanel(doc, ruleY + 4, header, opts?.renovation, await warehouseLine(header.warehouse_id));

  const fabric = await loadCustomerFabricMaps(items);
  // DO is QUANTITY-only (Owner 2026-06-26) — a delivery doc shows quantity /
  // volume, not money. The unit_price_sen still flows to the Sales Invoice.
  const listCell = (vals?: string[] | null): string =>
    vals && vals.length > 0 ? vals.join('\n') : EM_DASH;
  const descOf = (it: DoItem): string => {
    const composed = [it.description, docVariantLine(it, fabric.ext, fabric.desc), renoLineNote(opts?.renovation, it.id)]
      .filter((s): s is string => Boolean(s));
    if (composed.length === 0) return EM_DASH;
    const lines = keysOf(it).length > 0 ? appendPhotoMarker(composed) : composed;
    return stripBookText(lines.join('\n')) || EM_DASH;
  };
  const m3Of = (it: DoItem): string => (it.m3_milli != null ? (it.m3_milli / 1000).toFixed(3) : EM_DASH);

  const rows = items.map((it, idx) => {
    const seq = String(idx + 1).padStart(2, '0');
    return showPicking
      ? [seq, it.item_code, descOf(it), listCell(it.source_pos), listCell(it.racks), String(it.qty), m3Of(it)]
      : [seq, it.item_code, descOf(it), String(it.qty), m3Of(it)];
  });

  const qtyTotal = items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  const m3Total = items.reduce((sum, it) => sum + (it.m3_milli ?? 0), 0) / 1000;
  const foot = [[
    { content: 'TOTAL', colSpan: showPicking ? 5 : 3 },
    String(qtyTotal),
    m3Total.toFixed(3),
  ]];

  const pct = (p: number): number => (CONTENT_W * p) / 100;
  const idCol = { fontSize: S.tableHead, fontStyle: 'bold' as const };
  const columnStyles = showPicking
    ? {
        0: { cellWidth: pct(6), fontStyle: 'bold' as const },
        1: { cellWidth: pct(19), ...idCol },
        2: { cellWidth: 'auto' as const, fontStyle: 'bold' as const },
        3: { cellWidth: pct(22), ...idCol },
        4: { cellWidth: pct(7) },
        5: { cellWidth: pct(6), halign: 'right' as const, fontStyle: 'bold' as const },
        6: { cellWidth: pct(11), halign: 'right' as const },
      }
    : {
        0: { cellWidth: pct(6), fontStyle: 'bold' as const },
        1: { cellWidth: pct(19), ...idCol },
        2: { cellWidth: 'auto' as const, fontStyle: 'bold' as const },
        3: { cellWidth: pct(6), halign: 'right' as const, fontStyle: 'bold' as const },
        4: { cellWidth: pct(11), halign: 'right' as const },
      };

  const headRow = showPicking
    ? ['#', 'Item Code', 'Description', 'Source PO', 'Rack', 'Qty', 'm³']
    : ['#', 'Item Code', 'Description', 'Qty', 'm³'];
  const rightAlignedHeadAll = showPicking ? [5, 6] : [3, 4];
  const dropCode = CONTS_LINES_BY_NAME;
  const shiftKey = (i: number): number => (dropCode && i > 1 ? i - 1 : i);
  if (dropCode) {
    headRow.splice(1, 1);
    for (const r of rows) r.splice(1, 1);
    (foot[0]![0] as { colSpan: number }).colSpan -= 1;
  }
  const columnStylesShown = Object.fromEntries(Object.entries(columnStyles)
    .filter(([k]) => !(dropCode && Number(k) === 1))
    .map(([k, v]) => [shiftKey(Number(k)), v]));
  const rightAlignedHead = new Set(rightAlignedHeadAll.map(shiftKey));

  autoTable(doc, {
    startY: panelBottom + 4,
    head: [headRow],
    body: rows,
    foot,
    showFoot: 'lastPage',
    theme: 'plain',
    rowPageBreak: 'avoid',
    styles: {
      font: SANS,
      fontSize: S.body,
      cellPadding: { top: 1.8, right: 2, bottom: 1.8, left: 2 },
      valign: 'top',
      textColor: T.ink,
      lineColor: T.line,
      lineWidth: { bottom: RULE_THIN } as never,
    },
    headStyles: { fillColor: false as never, textColor: T.ink },
    footStyles: {
      fillColor: false as never,
      lineWidth: { top: RULE_HEAVY } as never,
      lineColor: T.line,
      textColor: T.ink,
      fontSize: S.tableFoot,
      fontStyle: 'bold',
    },
    columnStyles: columnStylesShown,
    margin: { left: M, right: M, bottom: PAGE_H - FOOTER_RULE_Y + 6 },
    ...rowSkuPhotoHooks(doc, shiftKey(2), (rowIndex) => rowSkuPhotos.get((items[rowIndex]?.item_code ?? '').trim())),
    willDrawCell: (data: {
      section: string;
      column: { index: number };
      cell: {
        x: number; y: number; width: number; height: number;
        text: string[]; styles: { halign?: string };
      };
    }): boolean | void => {
      if (data.section !== 'head') return;
      if (data.column.index === 0) {
        rule(doc, M, data.cell.y + data.cell.height, PAGE_W - M, RULE_HEAVY);
      }
      const label = data.cell.text.join(' ').toUpperCase();
      font(doc, S.tableHead, 'bold');
      setInk(doc, T.ink);
      const baseline = baselineOf(data.cell.y + 2, S.tableHead);
      if (rightAlignedHead.has(data.column.index)) {
        doc.text(label, data.cell.x + data.cell.width - 2, baseline, { align: 'right' });
      } else {
        doc.text(label, data.cell.x + 2, baseline);
      }
      return false;
    },
  });

  let finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? panelBottom);
  if (photoImages.size > 0) {
    const photoRes = drawItemPhotosBlock(doc, photoGroups, photoImages, {
      margin: M,
      contentW: CONTENT_W,
      startY: finalY + 6,
      pageBottom: CLOSING_TOP,
      pageTop: M,
      side: null,
      onNewPage: null,
    });
    if (photoRes.drew) finalY = photoRes.endY;
  }

  if (finalY > CLOSING_TOP) doc.addPage();

  const pageCount = doc.getNumberOfPages();
  const total = pageCount - startPage + 1;
  for (let p = startPage; p <= pageCount; p += 1) {
    doc.setPage(p);
    const pageOf = { page: p - startPage + 1, total };
    if (p === pageCount) drawClosing(doc, header, pageOf);
    else drawFooterOnly(doc, header, pageOf);
  }
  setInk(doc, T.ink);
}

export async function generateDeliveryOrderPdf(
  header: DoHeader,
  items: DoItem[],
  opts?: { docTitle?: string; docNoLabel?: string; showPicking?: boolean; action?: PdfAction; renovation?: RenoDocInfo | null },
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: DO_PAGE_FORMAT });
  await renderDeliveryOrderInto(doc, autoTable, header, items, opts);
  noteRenderedFrom(header);
  deliverPdf(doc, `${header.do_number}-${safeName(header.debtor_name || 'customer')}.pdf`, opts?.action);
}

export async function generateCombinedDeliveryOrderPdf(
  docs: Array<{ header: DoHeader; items: DoItem[]; renovation?: RenoDocInfo | null }>,
  opts?: { fileName?: string; docTitle?: string; docNoLabel?: string; showPicking?: boolean; action?: PdfAction },
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: DO_PAGE_FORMAT });
  for (let i = 0; i < docs.length; i += 1) {
    if (i > 0) doc.addPage();
    await renderDeliveryOrderInto(doc, autoTable, docs[i]!.header, docs[i]!.items, { ...opts, renovation: docs[i]!.renovation });
  }
  deliverPdf(doc, opts?.fileName ?? 'delivery-orders.pdf', opts?.action);
}
