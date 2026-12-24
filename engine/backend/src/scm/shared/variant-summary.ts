import { isFreeItemLine } from './free-item-campaign';

const str = (v: unknown): string => {
  if (v == null) return '';
  return String(v).trim();
};

const specialsList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map((x) => str(x)).filter(Boolean);
  const s = str(v);
  return s ? [s] : [];
};

const SPECIAL_ID = (s: string): string =>
  s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/NILON/g, 'NYLON');
const SPECIAL_PARTS = (s: string): string[] =>
  s.toUpperCase().replace(/NILON/g, 'NYLON').split(/[^A-Z0-9]+/).filter(Boolean);

const isReordering = (target: string, parts: string[]): boolean => {
  if (parts.length < 2 || !target) return false;
  if (parts.join('').length !== target.length) return false;
  const walk = (rest: string[], remaining: string): boolean => {
    if (rest.length === 0) return remaining === '';
    for (let i = 0; i < rest.length; i++) {
      if (!remaining.startsWith(rest[i])) continue;
      if (walk(rest.slice(0, i).concat(rest.slice(i + 1)), remaining.slice(rest[i].length))) return true;
    }
    return false;
  };
  return walk(parts, target);
};

export const compareSpecialLabels = (a: string, b: string): number =>
  (a < b ? -1 : a > b ? 1 : 0);

export const canonicalSpecialOrder = (labels: string[]): string[] =>
  labels.slice().sort(compareSpecialLabels);

export function foldRedundantSpecials(list: string[]): string[] {
  if (list.length < 2) return list;
  const info = list.map((v, i) => ({ v, i, id: SPECIAL_ID(v), n: SPECIAL_PARTS(v).length }));
  const richer = (b: typeof info[number], a: typeof info[number]): boolean =>
    (b.id.length !== a.id.length ? b.id.length > a.id.length : (b.n !== a.n ? b.n > a.n : b.i < a.i));
  return info
    .filter((a) => {
      if (!a.id || a.n !== 1) return true;
      return !info.some((b) => b !== a && b.id
        && (b.id === a.id || b.id.includes(a.id) || isReordering(a.id, SPECIAL_PARTS(b.v)))
        && richer(b, a));
    })
    .map((a) => a.v);
}

export function isColourKiv(
  variants: Record<string, unknown> | null | undefined,
): boolean {
  if (!variants || typeof variants !== 'object') return false;
  const committedSeries = str(variants.fabricId) || str(variants.fabricLabel);
  if (!committedSeries) return false;
  const colourConfirmed =
    str(variants.fabricCode) || str(variants.colorCode) || str(variants.colourCode)
    || str(variants.colourLabel) || str(variants.fabricColor);
  return !colourConfirmed;
}

const SUPERSEDED_NOTE = /\s*\[\s*superseded\s+by\b\s*([^\]]*?)(?:\s+on\s+\d{4}-\d{2}-\d{2})?\s*\]/i;
export function liveColour(v: string): string {
  const m = SUPERSEDED_NOTE.exec(v);
  if (!m) return v;
  const successor = m[1].trim();
  return successor || v.replace(SUPERSEDED_NOTE, '').trim();
}

const COLOUR_LABEL_WORD = /^(?:COL|COLOU?R|CLR|FABRIC|FAB|CODE)$/;

function colourTokens(text: string): string[] {
  return text.toUpperCase()
    .replace(/([A-Z])(?=\d)|(\d)(?=[A-Z])/g, '$1$2 ')
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .map((t) => (/^\d+$/.test(t) ? String(Number(t)) : t));
}

function noteOnlyRestates(note: string, printed: string): boolean {
  const have = new Set(colourTokens(printed));
  const words = colourTokens(note).filter((t) => !COLOUR_LABEL_WORD.test(t));
  return words.length > 0 && words.every((t) => have.has(t));
}

const str0 = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

export function buildVariantSummary(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
  opts?: { labelled?: boolean },
): string {
  if (!variants || typeof variants !== 'object') return '';

  const segments: string[] = [];

  const group = (itemGroup ?? '').toLowerCase();
  const isBedframe = group.includes('bedframe')
    || (group === 'renovation' && (str0(variants.divanHeight) !== '' || str0(variants.gap) !== ''));

  const fabricCodeRaw = liveColour(str(variants.fabricCode));
  const fabricSupplierCode = str(variants.fabricSupplierCode);
  const fabricParts = [fabricCodeRaw, str(variants.colorCode), str(variants.colourLabel)].map(liveColour);
  const presentFabric = fabricParts.filter(Boolean);
  const dedupedFabric = presentFabric.filter((p, i) =>
    !presentFabric.some((q, j) => j !== i && q !== p && (
      q.startsWith(`${p} `) || q.startsWith(`${p}(`)
      || q.endsWith(` ${p}`)
    )),
  );
  let fabric = [...new Set(dedupedFabric)].join(' ')
    || str(variants.fabricColor)
    || (str(variants.fabricLabel) ? `${str(variants.fabricLabel)} COLOUR KIV` : '');
  if (fabric && fabricSupplierCode && fabricSupplierCode !== fabricCodeRaw) {
    fabric = `${fabric} (${fabricSupplierCode})`;
  }
  const allFabrics = [fabric, ...specialsList(variants.extraFabricCodes).map(liveColour)].filter(Boolean).join(' + ');
  if (allFabrics) segments.push(opts?.labelled ? `Fabric: ${allFabrics}` : allFabrics);

  const leg = (str(variants.legHeight) || str(variants.sofaLegHeight)).toUpperCase();

  if (isBedframe) {
    const divan = str(variants.divanHeight);
    const legLabel = leg ? (/^NO\s*LEG$/.test(leg) ? leg : `LEG ${leg}`) : '';
    if (divan || legLabel) {
      const divanPart = divan ? `DIVAN ${divan}` : '';
      segments.push([divanPart, legLabel].filter(Boolean).join(' + '));
    }
    const gap = str(variants.gap);
    if (gap) segments.push(`GAP ${gap}`);
    const total = str(variants.totalHeight);
    if (total) segments.push(`T.Heights ${total}`);
  } else {
    const seat = str(variants.seatHeight) || str(variants.depth);
    if (seat) segments.push(`SEAT ${seat}`);
    if (leg)  segments.push(`LEG ${leg}`);
  }
  if (str(variants.curtainLayer).toUpperCase() === 'DOUBLE') segments.push('DOUBLE LAYER');

  /* RECORDED-ONLY specials (owner's choice 甲, 2026-09-03). An AutoCount-imported
     line's Desc2 asked for a PRICED option; recording it must make that option
     VISIBLE on every printed copy without re-charging a historical document, so
     the codes live in `variants.specialsRecorded` — a key NO pricing path reads
     — and are rendered HERE beside the picked ones. Deliberately merged into the
     same SPECIAL segment: whoever makes the item needs ONE list of the customer's
     requests, not two. A code the operator has since picked properly wins, so it
     is never printed twice. See
     docs/bugs/0636-298-migrated-lines-lost-their-special-order-because-recordin.md
     and backend/scripts/record-priced-specials-on-migrated-lines.mjs. */
  const picked = foldRedundantSpecials(specialsList(variants.specials ?? variants.special));
  const recordedRaw = specialsList(variants.specialsRecorded)
    .filter((c) => !picked.some((p) => p.toLowerCase() === c.toLowerCase()));
  const specials = [...canonicalSpecialOrder(picked), ...canonicalSpecialOrder(recordedRaw)];
  const choicesMap =
    variants.specialChoices && typeof variants.specialChoices === 'object'
      ? (variants.specialChoices as Record<string, unknown>)
      : null;
  const specialBits = specials.map((code) => {
    const chosen = choicesMap ? specialsList(choicesMap[code]) : [];
    return chosen.length ? `${code} (${chosen.join(', ')})` : code;
  });
  const extraRM = Math.round(Number(variants.extraAddonAmountRM ?? 0));
  const noteText = str(variants.extraAddonNote);
  const noteRestatesFabric = noteText !== '' && extraRM <= 0 && fabric !== ''
    && noteOnlyRestates(noteText, fabric);
  if ((noteText && !noteRestatesFabric) || extraRM > 0) {
    specialBits.push(noteText || 'Extra add-on');
  }
  if (specialBits.length) segments.push(`SPECIAL: ${specialBits.join(' + ')}`);

  if (isFreeItemLine(variants)) {
    const freeItem = variants.freeItem as { campaignName?: unknown } | undefined;
    const name = str(freeItem?.campaignName);
    segments.push(name ? `FREE · ${name}` : 'FREE');
  }

  return segments.filter(Boolean).join(' / ');
}
