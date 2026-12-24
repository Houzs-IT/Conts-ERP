export const DESC2_ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bDivan Full Cover\b/gi, 'Divan FC'],
  [/\bHB back fully covered\b/gi, 'HB back fully cover'],
  [/\bHB Fully Cover\b/gi, 'HB FC'],
  [/\bRight Drawer\b/gi, 'R Drawer'],
  [/\bLeft Drawer\b/gi, 'L Drawer'],
  [/\bFully Cover\b/gi, 'F.Cover'],
];

export function abbreviateDesc2(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = text;
  for (const [pattern, short] of DESC2_ABBREVIATIONS) {
    out = out.replace(pattern, short);
    if (out.length <= max) return out;
  }
  const pointed = pointSpecialsAtTheErp(out);
  if (pointed.length <= max) return pointed;
  return out;
}

export const SPECIAL_ORDER_POINTER = 'Special Order: Refer to ERP';

const SEGMENT = ' / ';

export function pointSpecialsAtTheErp(text: string): string {
  const segments = text.split(SEGMENT);
  let touched = false;
  const out = segments.map((seg) => {
    if (!/^\s*SPECIAL\s*:/i.test(seg)) return seg;
    touched = true;
    return SPECIAL_ORDER_POINTER;
  });
  return touched ? out.join(SEGMENT) : text;
}
