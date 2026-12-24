import { buildDefaultSofaCells, effectiveDelivery, findModule, fmtMoneySen, SOFA_MODULES, type Cell, type Depth } from '@2990s/shared';
import { formatPhone } from '@2990s/shared/phone';
import { parseProvenanceNote } from '../../shared/transfer-vocabulary';
import {
  orderSofaModuleRowsWithinBuilds,
  sortLinesByStoredLineNo,
  sortSoLinesByGroupRank,
} from '@2990s/shared/so-line-display';
import { drawSofaLayout } from './sofa-layout-pdf';
import { COMPANY, amountInWordsMyr, deliverPdf, drawInfoColumns, ensurePdfCjkFont, fmtDocDate, fmtDocStamp, letterheadLines, safeName, type PdfAction } from './pdf-common';
import { getBrandingLogoCache } from '../../../lib/branding';
import { drawDocLetterhead } from '../../../lib/renovation/renovation-doc-theme';
import { supplierBlock } from './pdf-party-blocks';
import { poDisplayNumber } from './po-status';
import {
  loadSupplierDocData,
  supplierCodeFor,
  docVariantLine,
  type SupplierRecord,
} from './supplier-doc-data';
import { loadSofaCompartmentArtForPrint } from './sales-order-queries';
import {
  blobToSquarePdfImage,
  buildPhotoGroups,
  collectPhotoImages,
  drawItemPhotosBlock,
  fetchLinePhotoForPdf,
  PHOTO_MARKER,
  photoKeyOwners,
  photoKeysOf,
  type PdfPhotoImage,
  type PhotoRegion,
} from './pdf-item-photos';
import { fetchProductionItemPhotoBlob } from './sales-order-queries';
import { isAttachmentKey, loadDocPdfPhotos } from './pdf-doc-photos';
import { authedFetch } from './authed-fetch';

type ProductionPdfSo = { doc_no: string; debtor_name?: string | null; phone?: string | null; email?: string | null; address1?: string | null; address2?: string | null; city?: string | null; postcode?: string | null };
type ProductionPdfMaterial = { item_code: string; description: string | null; uom: string | null; qty_needed: number | string; processing_date: string | null; delivery_date: string | null; notes?: string | null };
import { renoDetailRows, renoLineNote, type RenoDocInfo } from './renovation-doc-print';
import { deliverToAddress } from './warehouse-print';
import { stampWatermark } from '../../../lib/renovation/doc-watermark';

type PoHeader = {
  production_time_hours?: number | string | null;
  po_number:     string;
  id?:           string | null;
  revision?:     number | null;
  supplier_id?:  string | null;
  status:        string;
  po_date:       string;
  expected_at:   string | null;
  supplier_delivery_date_2?: string | null;
  supplier_delivery_date_3?: string | null;
  supplier_delivery_date_4?: string | null;
  currency:      string;
  subtotal_sen: number;
  tax_sen:     number;
  total_sen:   number;
  notes:         string | null;
  your_ref_no?:           string | null;
  source_so_doc_no?:      string | null;
  purchase_location_name?: string | null;
  delivery_address?: string | null;
  supplier?: {
    code:           string;
    name:           string;
    contact_person?: string | null;
    phone?:         string | null;
    fax?:           string | null;
    email?:         string | null;
    address?:       string | null;
    area?:          string | null;
    postcode?:      string | null;
    state?:         string | null;
    country?:       string | null;
    attention?:     string | null;
    payment_terms?: string | null;
  } | null;
};

type PoItem = {
  id?:           string | null;
  line_no?:      number | null;
  item_code: string;
  material_name: string;
  supplier_sku:  string | null;
  qty:           number;
  unit_price_sen: number;
  line_total_sen: number;
  uom?:           string | null;
  discount_sen?: number | null;
  delivery_date?: string | null;
  supplier_delivery_date_2?: string | null;
  supplier_delivery_date_3?: string | null;
  supplier_delivery_date_4?: string | null;
  notes?:         string | null;
  item_group?:    string | null;
  description?:   string | null;
  description2?:  string | null;
  variants?:      Record<string, unknown> | null;
  so_doc_no?:     string | null;
  photo_urls?:    string[] | null;
};

const fmtMoney = (centi: number, currency: string): string => fmtMoneySen(centi, currency);

const fmtAmount = (centi: number): string =>
  (centi / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const SOFA_MODULE_IDS_BY_LEN = SOFA_MODULES.map((m) => m.id).sort((a, b) => b.length - a.length);
function sofaCellFromLine(
  variants: Record<string, unknown> | null | undefined,
  itemCode: string | null | undefined,
): { cell: Cell; depth: Depth; groupKey: string; idx: number } | null {
  if (!variants || typeof variants !== 'object') return null;
  const v = variants as Record<string, unknown>;
  const x = v.x;
  const y = v.y;
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  if (typeof y !== 'number' || !Number.isFinite(y)) return null;
  const code = (itemCode ?? '').trim();
  const moduleId = SOFA_MODULE_IDS_BY_LEN.find((id) => code.endsWith(id)) ?? null;
  if (!moduleId || !findModule(moduleId)) return null;
  const rot: 0 | 90 | 180 | 270 = v.rot === 90 || v.rot === 180 || v.rot === 270 ? v.rot : 0;
  const depthRaw = v.depth;
  const depth: Depth = typeof depthRaw === 'string' && depthRaw.trim() ? depthRaw : '24';
  const groupKey = typeof v.summary === 'string' && v.summary.trim() ? v.summary.trim() : '';
  const idx = typeof v.cellIndex === 'number' && Number.isFinite(v.cellIndex) ? v.cellIndex : 0;
  return { cell: { moduleId, x, y, rot }, depth, groupKey, idx };
}

const SOFA_MODULE_TOKEN_RE = /([A-Za-z0-9]+(?:\([A-Za-z]+\))+|CNR|Console|STOOL|1NA|2NA|1S|2S|3S)\s*$/;
function sofaModuleFromLine(
  itemCode: string | null | undefined,
  fallbackText: string | null | undefined,
): { moduleId: string; baseModel: string } | null {
  const code = (itemCode ?? '').trim();
  if (code) {
    const suffix = SOFA_MODULE_IDS_BY_LEN.find((id) => code.endsWith(id));
    if (suffix && findModule(suffix)) {
      const base = code.slice(0, code.length - suffix.length).replace(/[-\s]+$/, '');
      return { moduleId: suffix, baseModel: base };
    }
  }
  const text = (fallbackText ?? '').trim();
  const m = text.match(SOFA_MODULE_TOKEN_RE);
  const token = m?.[1]?.trim();
  if (token && findModule(token)) {
    return { moduleId: token, baseModel: '' };
  }
  return null;
}

type JsPdf = import('jspdf').jsPDF;
type AutoTableFn = (typeof import('jspdf-autotable'))['default'];

async function renderProductionOrderInto(
  doc: JsPdf,
  autoTable: AutoTableFn,
  header: PoHeader,
  items: PoItem[],
  opts?: { docTitle?: string; sofaPhotos?: Record<string, string>; renovation?: RenoDocInfo | null },
): Promise<{ supplierName: string }> {
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 10;
  const docTitle = opts?.docTitle ?? 'PRODUCTION ORDER';

  const { skuMap, fabricMap, fabricDescMap, supplier: fullSupplier } = await loadSupplierDocData(header.supplier_id, items);



  const orderedItems = orderSofaModuleRowsWithinBuilds(
    sortSoLinesByGroupRank(
      sortLinesByStoredLineNo(items.map((it) => ({ ...it, item_code: it.item_code, __row: it }))),
      (r) => r.item_group as string | null | undefined,
    ),
  ).map((r) => r.__row);

  const poId = (header.id ?? '').trim();
  const [job, materialsRes] = await Promise.all([
    authedFetch<{ linkedSo?: ProductionPdfSo | null }>(`/production-orders/${poId}`).catch(() => null),
    authedFetch<{ materials?: ProductionPdfMaterial[] }>(`/production-orders/${poId}/materials`).catch(() => null),
  ]);
  const so = job?.linkedSo ?? null;
  const materials = materialsRes?.materials ?? [];
  const attached = await loadDocPdfPhotos('production_order', poId);
  const keysOf = (it: PoItem): string[] => [...photoKeysOf(it.photo_urls), ...attached.lineKeys(it.id)];
  const photoGroups = [
    ...buildPhotoGroups(orderedItems.map((it) => ({
      code: it.item_code,
      photoKeys: keysOf(it),
    }))),
    ...attached.documentGroups,
  ];
  const photoOwners = photoKeyOwners(orderedItems.map((it) => ({
    id: it.id ?? null,
    photoKeys: photoKeysOf(it.photo_urls),
  })));
  const photoImages: Map<string, PdfPhotoImage> = photoGroups.length > 0 && poId !== ''
    ? await collectPhotoImages(
        photoGroups,
        (key) => {
          if (isAttachmentKey(key)) return attached.readBlob(key);
          const ownerId = photoOwners.get(key);
          if (!ownerId) return Promise.reject(new Error('photo_owner_missing'));
          return fetchLinePhotoForPdf((k) => fetchProductionItemPhotoBlob(poId, ownerId, k), key);
        },
        blobToSquarePdfImage,
      )
    : new Map<string, PdfPhotoImage>();

  await ensurePdfCjkFont(doc, [
    header, items, fullSupplier, skuMap, fabricMap,
  ]);

  let y = drawDocLetterhead(doc, {
    title: docTitle.toUpperCase(),
    name: COMPANY.shortName,
    logo: getBrandingLogoCache(),
    lines: letterheadLines(),
    meta: [{ label: '', value: poDisplayNumber(header.po_number, header.revision) }, { label: '', value: fmtDocDate(header.po_date) }],
    margin,
  }) + 2;

  const s: Partial<SupplierRecord> = { ...(fullSupplier ?? {}), ...(header.supplier ?? {}) };
  const sFull = fullSupplier ?? {};
  const supplierAddressLines = [
    s.address,
    sFull.area,
    [sFull.postcode, sFull.state].filter(Boolean).join(' ').trim() || null,
    sFull.country,
  ].filter(Boolean) as string[];

  const lineSoDocs = [...new Set(items.map((it) => (it.so_doc_no ?? '').trim()).filter(Boolean))];
  const noteSoDocTokens = parseProvenanceNote(header.notes);
  const noteSoDocs = noteSoDocTokens.join(', ');
  const yourRef = header.your_ref_no
    ?? header.source_so_doc_no
    ?? (lineSoDocs.length > 0 ? lineSoDocs.join(', ') : noteSoDocs);
  const singleSourceSo = (!lineSoDocs.length && noteSoDocTokens.length === 1) ? noteSoDocTokens[0]! : '';

  y = drawInfoColumns(doc, y,
    {
      title: 'CUSTOMER',
      rows: so ? [
        ['Name', so.debtor_name],
        ['Phone', formatPhone(so.phone ?? '') || so.phone],
        ['Email', so.email],
        ['Site', [so.address1, so.address2, [so.city, so.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
        ['Sales order', so.doc_no],
      ] : [['Sales order', 'None linked']],
    },
    {
      title: 'PRODUCTION ORDER DETAILS',
      rows: [
        ['Production Order No', poDisplayNumber(header.po_number, header.revision)],
        ['Your Ref No', yourRef],
        ...renoDetailRows(opts?.renovation).slice(0, 3),
        ['Date', fmtDocDate(header.po_date)],
        ['Production Time', header.production_time_hours != null ? `${Number(header.production_time_hours)} hours` : '—'],
        ['Completion date', (() => {
          const eff = effectiveDelivery(
            header.expected_at,
            header.supplier_delivery_date_2,
            header.supplier_delivery_date_3,
            header.supplier_delivery_date_4,
          );
          return eff ? fmtDocDate(eff) : '';
        })()],
      ],
    },
    margin,
  );

  const deliverToName = (header.purchase_location_name ?? '').trim();
  const deliverToAddr = deliverToAddress(deliverToName, (header.delivery_address ?? '').trim(), opts?.renovation);
  if (deliverToName || deliverToAddr) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(110);
    doc.text('DELIVER TO', margin, y); doc.setTextColor(0);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    const dtW = pageW - margin * 2 - 26;
    const dtLines: string[] = [];
    if (deliverToName) dtLines.push(...(doc.splitTextToSize(deliverToName, dtW) as string[]));
    if (deliverToAddr) dtLines.push(...(doc.splitTextToSize(deliverToAddr, dtW) as string[]));
    doc.text(dtLines, margin + 26, y);
    y += Math.max(1, dtLines.length) * 4 + 2;
  }
  y += 2;


  type Row = [string, string, string, string, string, string, string, string];
  const rows: Row[] = orderedItems.map((it) => {
    const specs = docVariantLine(it, fabricMap, fabricDescMap, { labelled: true })
      || (it.description2 ?? '').trim();
    const lineEff = effectiveDelivery(
      it.delivery_date,
      it.supplier_delivery_date_2,
      it.supplier_delivery_date_3,
      it.supplier_delivery_date_4,
    );
    const descParts = [
      `${it.description ?? it.material_name}${photoKeysOf(it.photo_urls).length > 0 ? PHOTO_MARKER : ''}`,
      specs || null,
      (it.notes ?? '').trim() ? `Remark: ${(it.notes ?? '').trim()}` : null,
      lineEff ? `Delivery: ${fmtDocDate(lineEff)}` : null,
      renoLineNote(opts?.renovation, it.id, true) || null,
    ].filter(Boolean) as string[];
    return [
      (it.so_doc_no ?? '').trim() || singleSourceSo || '—',
      supplierCodeFor(it, skuMap).replace(/^—$/, '') || it.item_code || '—',
      [...new Set(descParts)].join('\n'),
      (it.uom ?? 'UNIT').toUpperCase(),
      String(it.qty),
      fmtAmount(it.unit_price_sen),
      it.discount_sen ? fmtAmount(it.discount_sen) : '',
      fmtAmount(it.line_total_sen),
    ];
  });

  const totalPagesExp = '{total_pages}';
  const drawPageHeader = (pageNumber: number) => {
    if (pageNumber === 1) return;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(80);
    const prefix = `${poDisplayNumber(header.po_number, header.revision)} · Page ${pageNumber} of `;
    doc.text(`${prefix}${totalPagesExp}`, pageW - margin - doc.getTextWidth(`${prefix}1`), 10);
    doc.setTextColor(0);
  };

  autoTable(doc, {
    startY: y,
    head: [[
      'For SO', 'Item Code', 'Description', 'UOM', 'Qty',
      `U/Price ${header.currency}`, 'Disc.', `Total ${header.currency}`,
    ]],
    body: rows,
    theme: 'plain',
    rowPageBreak: 'avoid',
    styles: { fontSize: 8.5, cellPadding: { top: 1.5, right: 1.5, bottom: 1.5, left: 1.5 }, lineColor: [120, 120, 120], lineWidth: 0.1 },
    headStyles: { fontStyle: 'bold', halign: 'left', valign: 'middle', lineWidth: { top: 0.4, bottom: 0.4 } as never },
    bodyStyles: { valign: 'top' },
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 38, fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 11 },
      4: { cellWidth: 10, halign: 'right' },
      5: { cellWidth: 19, halign: 'right' },
      6: { cellWidth: 11, halign: 'right' },
      7: { cellWidth: 19, halign: 'right' },
    },
    margin: { left: margin, right: margin, top: 16 },
    didDrawPage: (data) => drawPageHeader(data.pageNumber),
  });

  let lastY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 5;

  if (lastY > 250) { doc.addPage(); drawPageHeader(doc.getNumberOfPages()); lastY = 20; }
  const totalsX = pageW - margin - 70;
  const drawRow = (label: string, val: string, ry: number, bold = false, ruled = false) => {
    if (ruled) { doc.setDrawColor(0); doc.line(totalsX, ry - 3, pageW - margin, ry - 3); }
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.text(label, totalsX,        ry);
    doc.text(val,   pageW - margin, ry, { align: 'right' });
  };
  doc.setFontSize(9);
  let totY = lastY;
  drawRow('Subtotal', fmtMoney(header.subtotal_sen, header.currency), totY); totY += 4;
  if (header.tax_sen > 0) {
    drawRow('Tax',    fmtMoney(header.tax_sen,      header.currency), totY); totY += 4;
  }
  doc.setFontSize(11);
  drawRow('TOTAL',    fmtMoney(header.total_sen,    header.currency), totY + 2, true, true);

  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
  const words = doc.splitTextToSize(amountInWordsMyr(header.total_sen), totalsX - margin - 6) as string[];
  doc.text(words, margin, lastY);
  doc.setFont('helvetica', 'normal');
  const wordsY = lastY + words.length * 3.6 + 2;
  doc.setFontSize(8); doc.setTextColor(110);
  doc.text('E. & O.E.', margin, wordsY);
  doc.setTextColor(0);
  lastY = Math.max(totY + 8, wordsY + 6);

  if (header.notes) {
    doc.setFont('helvetica', 'bold');  doc.setFontSize(9);
    doc.text('Remarks:', margin, lastY);
    doc.setFont('helvetica', 'normal');
    lastY += 4;
    header.notes.split('\n').forEach((line) => {
      doc.text(line, margin, lastY);
      lastY += 4;
    });
    lastY += 4;
  }

  type DistinctSofa = { cells: Cell[]; depth: Depth; model: string; soNo: string };
  const sofaGroups = new Map<
    string,
    { parts: Array<{ cell: Cell; idx: number }>; depth: Depth; model: string; soNo: string }
  >();
  const fallbackGroups = new Map<
    string,
    { modules: Array<{ moduleId: string }>; depth: Depth; model: string; soNo: string }
  >();
  const geometryKeys = new Set<string>();
  const baseModelKey = (soNo: string, baseModel: string): string => `${soNo}|${baseModel.toUpperCase()}`;

  for (const it of items) {
    const soNo = (it.so_doc_no ?? '').trim();
    const part = sofaCellFromLine(it.variants, it.item_code);
    if (part) {
      const gk = `${soNo}|${part.groupKey}`;
      let g = sofaGroups.get(gk);
      if (!g) {
        const model = (part.groupKey ? (part.groupKey.split('·')[0] ?? '').trim() : '')
          || (it.material_name ?? '').trim()
          || (it.item_code ?? '').trim();
        g = { parts: [], depth: part.depth, model, soNo };
        sofaGroups.set(gk, g);
      }
      g.parts.push({ cell: part.cell, idx: part.idx });
      const bm = sofaModuleFromLine(it.item_code, it.material_name ?? it.description);
      if (bm) geometryKeys.add(baseModelKey(soNo, bm.baseModel));
      continue;
    }
    if ((it.item_group ?? '').toLowerCase() !== 'sofa') continue;
    const mod = sofaModuleFromLine(it.item_code, it.material_name ?? it.description);
    if (!mod) continue;
    const depthRaw = (it.variants as { depth?: unknown } | null)?.depth;
    const depth: Depth = typeof depthRaw === 'string' && depthRaw.trim() ? depthRaw : '24';
    const fk = baseModelKey(soNo, mod.baseModel);
    let fg = fallbackGroups.get(fk);
    if (!fg) {
      const model = (it.material_name ?? '').trim() || (it.item_code ?? '').trim();
      fg = { modules: [], depth, model, soNo };
      fallbackGroups.set(fk, fg);
    }
    fg.modules.push({ moduleId: mod.moduleId });
  }

  const distinctSofas: DistinctSofa[] = [];
  for (const g of sofaGroups.values()) {
    const cells = g.parts.sort((a, b) => a.idx - b.idx).map((p) => p.cell);
    if (cells.length === 0) continue;
    const caption = cells.map((c) => c.moduleId).filter(Boolean).join(' + ') || g.model;
    distinctSofas.push({ cells, depth: g.depth, model: caption, soNo: g.soNo });
  }
  for (const [fk, g] of fallbackGroups) {
    if (geometryKeys.has(fk)) continue;
    const cells = buildDefaultSofaCells(g.modules, g.depth);
    if (cells.length === 0) continue;
    const caption = cells.map((c) => c.moduleId).join(' + ') || g.model;
    distinctSofas.push({ cells, depth: g.depth, model: caption, soNo: g.soNo });
  }

  let photoSide: PhotoRegion | null = null;
  if (distinctSofas.length > 0) {
    const contentW = pageW - margin * 2;
    const DIAGRAM_W = 36;
    const DIAGRAM_H = 34;
    const CAP_H = 4;
    const GAP_X = 6;
    const ROW_H = DIAGRAM_H + CAP_H + 6;
    const perRow = Math.max(1, Math.floor((contentW + GAP_X) / (DIAGRAM_W + GAP_X)));

    const TITLE_H = 8;
    if (lastY + TITLE_H + ROW_H > 285) {
      doc.addPage(); drawPageHeader(doc.getNumberOfPages()); lastY = 20;
    }

    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(0);
    doc.text('Sofa layout — viewed from above, front faces the TV', margin, lastY);
    lastY += 6;

    let col = 0;
    let rowTop = lastY;
    const sofaArt = opts?.sofaPhotos
      ?? await loadSofaCompartmentArtForPrint(
        distinctSofas.flatMap((s2) => s2.cells.map((c) => c.moduleId)),
      );
    for (const sofa of distinctSofas) {
      if (col >= perRow) {
        col = 0;
        rowTop += ROW_H;
      }
      if (rowTop + ROW_H > 290) {
        doc.addPage(); drawPageHeader(doc.getNumberOfPages());
        rowTop = 20;
        col = 0;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(0);
        doc.text('Sofa layout — viewed from above, front faces the TV (cont.)', margin, rowTop);
        rowTop += 6;
      }
      const dx = margin + col * (DIAGRAM_W + GAP_X);
      const drawn = drawSofaLayout(doc, sofa.cells, sofa.depth, dx, rowTop, DIAGRAM_W, DIAGRAM_H, sofaArt);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(80);
      const capParts = [sofa.model, sofa.soNo].filter(Boolean);
      const capLines = doc.splitTextToSize(capParts.join(' · ') || 'Sofa', DIAGRAM_W) as string[];
      const capY = rowTop + Math.max(drawn, DIAGRAM_H) + 2.5;
      doc.text(capLines, dx + DIAGRAM_W / 2, capY, { align: 'center' });
      doc.setTextColor(0);
      col += 1;
    }
    if (col < perRow) {
      const sideX = margin + col * (DIAGRAM_W + GAP_X);
      photoSide = { x: sideX, y: rowTop, w: pageW - margin - sideX, bottom: rowTop + ROW_H };
    }
    lastY = rowTop + ROW_H;
  }

  if (photoImages.size > 0) {
    const photoRes = drawItemPhotosBlock(doc, photoGroups, photoImages, {
      margin,
      contentW: pageW - margin * 2,
      startY: lastY,
      pageBottom: 275,
      pageTop: 20,
      side: photoSide,
      onNewPage: () => drawPageHeader(doc.getNumberOfPages()),
    });
    if (photoRes.drew) {
      lastY = photoRes.pagesAdded > 0
        ? photoRes.endY + 6
        : Math.max(lastY, photoRes.endY + 6);
    }
  }

  if (materials.length > 0) {
    if (lastY > 250) { doc.addPage(); drawPageHeader(doc.getNumberOfPages()); lastY = 20; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text('RAW MATERIALS', margin, lastY + 2);
    autoTable(doc, {
      startY: lastY + 4,
      head: [['Material', 'Description', 'UOM', 'Qty', 'Processing date', 'Delivery date']],
      body: materials.map((m) => [m.item_code, [m.description ?? '', (m.notes ?? '').trim() ? `Remark: ${(m.notes ?? '').trim()}` : ''].filter(Boolean).join('\n'), m.uom ?? '', String(Number(m.qty_needed)), m.processing_date ? fmtDocDate(m.processing_date) : '', m.delivery_date ? fmtDocDate(m.delivery_date) : '']),
      theme: 'plain',
      styles: { fontSize: 8.5, cellPadding: 1.5 },
      headStyles: { fontStyle: 'bold' },
      margin: { left: margin, right: margin },
    });
    lastY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? lastY) + 6;
  }

  if (lastY > 240) { doc.addPage(); drawPageHeader(doc.getNumberOfPages()); lastY = 20; }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
  doc.setDrawColor(120); doc.setLineWidth(0.2);
  const sigW = (pageW - margin * 2) / 2 - 4;
  doc.rect(margin,            lastY, sigW, 24);
  doc.rect(margin + sigW + 8, lastY, sigW, 24);
  doc.text(`Authorised Signature (${COMPANY.name})`, margin + 2,            lastY + 21);
  doc.text('Completed by',               margin + sigW + 8 + 2, lastY + 21);
  lastY += 28;

  return { supplierName: s.name ?? 'supplier' };
}

const PO_TOTAL_PAGES_EXP = '{total_pages}';

function finalizePoPdf(doc: JsPdf): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(110);
    doc.text(
      `Page ${p} of ${pageCount}    ·    Generated ${fmtDocStamp()}`,
      pageW / 2, 287, { align: 'center' },
    );
    doc.setTextColor(0);
  }
  const docWithTotals = doc as unknown as { putTotalPages?: (exp: string) => unknown };
  if (typeof docWithTotals.putTotalPages === 'function') {
    docWithTotals.putTotalPages(PO_TOTAL_PAGES_EXP);
  }
}

export async function generateProductionOrderPdf(
  header: PoHeader,
  items: PoItem[],
  opts?: { docTitle?: string; action?: PdfAction; sofaPhotos?: Record<string, string>; renovation?: RenoDocInfo | null },
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { supplierName } = await renderProductionOrderInto(doc, autoTable, header, items, opts);
  finalizePoPdf(doc);
  deliverPdf(
    doc,
    `${poDisplayNumber(header.po_number, header.revision)}-${safeName(supplierName)}.pdf`,
    opts?.action,
  );
}

export async function productionOrderPdfBase64(
  header: PoHeader,
  items: PoItem[],
  opts?: { docTitle?: string; sofaPhotos?: Record<string, string> },
): Promise<string> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  await renderProductionOrderInto(doc, autoTable, header, items, opts);
  finalizePoPdf(doc);
  stampWatermark(doc);
  const uri = doc.output('datauristring');
  return uri.slice(uri.indexOf(',') + 1);
}

export async function generateCombinedProductionOrderPdf(
  pos: Array<{ header: PoHeader; items: PoItem[] }>,
  opts?: { docTitle?: string; fileName?: string; action?: PdfAction; sofaPhotos?: Record<string, string> },
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  for (let i = 0; i < pos.length; i += 1) {
    if (i > 0) doc.addPage();
    await renderProductionOrderInto(doc, autoTable, pos[i]!.header, pos[i]!.items, opts);
  }
  finalizePoPdf(doc);
  deliverPdf(doc, opts?.fileName ?? 'purchase-orders.pdf', opts?.action);
}
