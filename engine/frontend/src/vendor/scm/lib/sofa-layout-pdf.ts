import {
  findModule,
  moduleFootprint,
  cellsBbox,
  type Cell,
  type Depth,
} from '@2990s/shared';
import { cornerCompositeFromCells, drawCornerSofa } from './sofa-corner-pdf';

type JsPdf = import('jspdf').jsPDF;

export function drawSofaLayout(
  doc: JsPdf,
  cells: Cell[],
  depth: Depth,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
  photos?: Record<string, string>,
): number {
  if (!Array.isArray(cells) || cells.length === 0) return 0;

  const bbox = cellsBbox(cells, depth);
  if (!bbox || !(bbox.w > 0) || !(bbox.h > 0)) return 0;

  const TV_BLOCK = 6;

  const usableH = maxH - TV_BLOCK;
  if (usableH <= 1) return 0;

  const scale = Math.min(maxW / bbox.w, usableH / bbox.h);
  if (!(scale > 0) || !Number.isFinite(scale)) return 0;

  const sofaW = bbox.w * scale;
  const sofaH = bbox.h * scale;

  const ox = x + Math.max(0, (maxW - sofaW) / 2);
  const oy = y;

  const corner = cornerCompositeFromCells(cells, depth);
  if (corner) {
    const quarter = ((Math.round(corner.rot / 90) % 4) + 4) % 4;
    const swap = quarter === 1 || quarter === 3;
    drawCornerSofa(doc, corner.geo, ox, oy, swap ? sofaH : sofaW, swap ? sofaW : sofaH);
  } else
  for (const c of cells) {
    if (!c || typeof c.moduleId !== 'string') continue;
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    const m = findModule(c.moduleId);
    if (!m) continue;
    const fp = moduleFootprint(m, c.rot, depth);
    if (!(fp.w > 0) || !(fp.h > 0)) continue;
    const px = ox + (c.x - bbox.x) * scale;
    const py = oy + (c.y - bbox.y) * scale;
    const w = fp.w * scale;
    const h = fp.h * scale;
    const art = photos?.[c.moduleId];
    if (art) {
      try {
        doc.addImage(art, px, py, w, h);
        continue;
      } catch {
        /* fall through to the drawn schematic */
      }
    }
    doc.setLineWidth(0.2);
    doc.setDrawColor(120);
    doc.setFillColor(244, 238, 226);
    doc.rect(px, py, w, h, 'FD');
    const t = Math.max(0.8, Math.min(h * 0.26, 2.4)); // strip thickness (mm)
    const eps = 0.5;
    doc.setFillColor(196, 162, 110);
    doc.rect(px, py, w, t, 'F');
    if (Math.abs(c.x - bbox.x) < eps) doc.rect(px, py, t, h, 'F');
    if (Math.abs((c.x + fp.w) - (bbox.x + bbox.w)) < eps) doc.rect(px + w - t, py, t, h, 'F');
  }

  const sofaBottom = oy + sofaH;
  const cx = ox + sofaW / 2;

  const triH = 1.8;
  const triHalf = 1.4;
  const triTopY = sofaBottom + 0.8;
  doc.setFillColor(60, 60, 60);
  doc.triangle(
    cx, triTopY,
    cx - triHalf, triTopY + triH,
    cx + triHalf, triTopY + triH,
    'F',
  );

  const tvW = Math.min(sofaW * 0.45, 14);
  const tvH = 2.4;
  const tvX = cx - tvW / 2;
  const tvY = triTopY + triH + 0.6;
  doc.setFillColor(60, 60, 60);
  doc.rect(tvX, tvY, tvW, tvH, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5);
  doc.setTextColor(255);
  doc.text('TV', cx, tvY + tvH - 0.7, { align: 'center' });
  doc.setTextColor(0);

  return (tvY + tvH) - oy + 0.5;
}
