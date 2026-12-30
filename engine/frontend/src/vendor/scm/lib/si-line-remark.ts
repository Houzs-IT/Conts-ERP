// The remark typed on a sales invoice's own line (finance, 30 Dec 2026): it prints in place of the product's description.
import { stripBookText } from './book-text';

export type RemarkLine = { notes?: string | null; do_item_id?: string | null };

/** A line made from a delivery order carries that order's note, and a cleaning invoice's keeps its job numbers
    ("tasks:…"): neither was typed for this invoice, so neither prints or is edited here. */
export const takesLineRemark = (l: RemarkLine): boolean => !l.do_item_id && !/^tasks:/.test(l.notes ?? '');

/** The line's own remark, '' when it has none. */
export const lineRemarkOf = (l: RemarkLine): string => (takesLineRemark(l) ? stripBookText(l.notes).trim() : '');
