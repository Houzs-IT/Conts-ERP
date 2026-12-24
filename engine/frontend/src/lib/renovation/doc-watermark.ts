import type { jsPDF } from 'jspdf';
import { brandLogoFor } from './brand-logos';
import { CONTS_LINES_BY_NAME } from '../../conts/flowRules';

type Logo = { dataUrl: string; format: 'PNG' | 'JPEG'; width: number; height: number };

export const WATERMARK_ANGLE = 45;
export const WATERMARK_ALPHA = 0.1;
const WATERMARK_SHARE = 0.86;

export function letterheadLogoOf(name: string, logo: Logo | null | undefined): Logo {
  const squareConts = logo != null && logo.width / logo.height < 1.6 && /the\s*conts/i.test(name);
  return logo && !squareConts ? logo : brandLogoFor(name);
}

const logos = new WeakMap<object, Logo>();
const stamped = new WeakSet<object>();

export function rememberLetterheadLogo(doc: object, logo: Logo): void {
  logos.set(doc, logo);
}

export function stampWatermark(doc: jsPDF): void {
  if (!CONTS_LINES_BY_NAME || stamped.has(doc)) return;
  const logo = logos.get(doc);
  if (!logo) return;
  stamped.add(doc);
  try {
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const rad = (WATERMARK_ANGLE * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const scale = Math.min((pageW * WATERMARK_SHARE) / (logo.width * c + logo.height * s), (pageH * 0.8) / (logo.width * s + logo.height * c));
    const w = logo.width * scale, h = logo.height * scale;
    const px = pageW / 2 - (w / 2) * c + (h / 2) * s;
    const py = pageH / 2 + (w / 2) * s + (h / 2) * c;
    const current = doc.getCurrentPageInfo().pageNumber;
    for (let p = 1; p <= doc.getNumberOfPages(); p += 1) {
      doc.setPage(p);
      doc.saveGraphicsState();
      const GState = (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState;
      doc.setGState(new GState({ opacity: WATERMARK_ALPHA }) as never);
      doc.addImage(logo.dataUrl, logo.format, px, py - h, w, h, undefined, 'FAST', WATERMARK_ANGLE);
      doc.restoreGraphicsState();
    }
    doc.setPage(current);
  } catch {
    /* A watermark that cannot be drawn never stops the document. */
  }
}
