export type Rgb = [number, number, number];

export const PT = 25.4 / 72;

export const pt = (points: number): number => points * PT;

export const charSpace = (sizePt: number, em: number): number => pt(sizePt) * em;

export const DO_THEME = {
  ink: [0, 0, 0] as Rgb,
  line: [0, 0, 0] as Rgb,
} as const;

export const DO_SIZE = {
  min: 9,
  title: 18,
  docNo: 13,
  company: 15,
  meta: 10,
  caption: 10,
  customer: 13,
  body: 10.5,
  tableHead: 9.5,
  tableFoot: 10.5,
  sigTitle: 11,
  sigField: 10,
  footer: 9,
} as const;

export const SANS = 'helvetica';
