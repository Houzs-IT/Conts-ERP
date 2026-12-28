export const TRANSFER_DOC = {
  so:  'Sales Order',
  po:  'Purchase Order',
  do:  'Delivery Order',
  si:  'Sales Invoice',
  dr:  'Delivery Return',
  grn: 'Goods Received',
  pi:  'Purchase Invoice',
  pr:  'Purchase Return',
  co:  'Consignment Order',
  cn:  'Consignment Note',
  cr:  'Consignment Return',
  pco: 'Purchase Consignment Order',
  pcr: 'Consignment Receive',
} as const;

export type TransferDoc = keyof typeof TRANSFER_DOC;

export const transferToLabel = (destination: TransferDoc): string =>
  `Transfer to ${TRANSFER_DOC[destination]}`;

export const transferFromLabel = (source: TransferDoc): string =>
  `Transfer from ${TRANSFER_DOC[source]}`;

export const TRANSFER_DOC_SHORT = {
  so:  'SO',
  po:  'PO',
  do:  'DO',
  si:  'SI',
  dr:  'DR',
  grn: 'GRN',
  pi:  'PI',
  pr:  'PR',
  co:  'CO',
  cn:  'CSN',
  cr:  'CR',
  pco: 'Order',
  pcr: 'Receive',
} as const;

export const transferFromColumnLabel = (source: TransferDoc): string =>
  `Transfer From (${TRANSFER_DOC_SHORT[source]})`;

export const transferToColumnLabel = (destination: TransferDoc): string =>
  `Transfer To (${TRANSFER_DOC_SHORT[destination]})`;

export const provenanceNoteLabel = (source: TransferDoc): string =>
  transferFromLabel(source);

export const provenanceNote = (
  source: TransferDoc,
  docNos: readonly string[],
): string => {
  const list = [...new Set(docNos.map((d) => String(d).trim()).filter(Boolean))];
  return `${provenanceNoteLabel(source)}: ${list.join(', ')}`;
};

export const PROVENANCE_NOTE_LABELS: readonly string[] = [
  provenanceNoteLabel('so'),
  'From SOs',
  'From SO',
]
  .slice()
  .sort((a, b) => b.length - a.length);

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const PROVENANCE_LABEL_ALTERNATION: string =
  PROVENANCE_NOTE_LABELS.map(escapeRegExp).join('|');

export const provenanceNoteRe = (): RegExp =>
  new RegExp(`^\\s*(?:${PROVENANCE_LABEL_ALTERNATION}):\\s*(.+)$`, 'im');

export const parseProvenanceNote = (note: string | null | undefined): string[] => {
  if (!note) return [];
  const m = provenanceNoteRe().exec(String(note).trim());
  if (!m || !m[1]) return [];
  return [...new Set(m[1].split(',').map((s) => s.trim()).filter(Boolean))];
};

export const provenanceNoteSqlPattern = (): string =>
  `(${PROVENANCE_LABEL_ALTERNATION}):`;

export const relabelProvenanceNote = (
  note: string | null | undefined,
  source: TransferDoc = 'so',
): string => {
  if (!note) return String(note ?? '');
  const original = String(note);
  const trimmed = original.trim();
  const m = provenanceNoteRe().exec(trimmed);
  if (!m) return original;

  const leading = original.length - original.trimStart().length;
  const matchStart = leading + m.index;
  const head = m[0].slice(0, m[0].length - m[1]!.length);
  const colon = head.lastIndexOf(':');
  const labelStart = matchStart + (head.length - head.trimStart().length);
  const labelEnd = matchStart + colon;

  const current = provenanceNoteLabel(source);
  if (original.slice(labelStart, labelEnd) === current) return original;
  return original.slice(0, labelStart) + current + original.slice(labelEnd);
};
