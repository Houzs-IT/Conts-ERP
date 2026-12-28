import { fmtDate, fmtDayMonth, fmtTime } from "../vendor/shared/format";

import type { AcDocGroup, AcOutboxRow } from "./autocountOutbox";

const AC_DMY = /^\d{2}\/\d{2}\/\d{4}$/;

export const AC_NO_VALUE = "—";

export const AC_REGISTER_COLUMNS = [
  { key: "status", label: "Status" },
  { key: "document", label: "Document" },
  { key: "type", label: "Type" },
  { key: "op", label: "What was sent" },
  { key: "book", label: "In the book as" },
  { key: "sends", label: "Sends" },
  { key: "when", label: "When" },
  { key: "action", label: "" },
] as const;

export type AcBookVerdict = "same" | "prefixed" | "different" | "not-recorded" | "not-yet";

export interface AcBookNumber {
  verdict: AcBookVerdict;
  number: string | null;
  flagged: boolean;
}

const acSameNumber = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

const acPrefixedNumber = (erpNo: string, bookNo: string): boolean => {
  const erp = erpNo.trim().toLowerCase();
  const book = bookNo.trim().toLowerCase();
  if (book === "" || erp.length <= book.length) return false;
  if (!erp.endsWith(book)) return false;
  return erp.slice(0, erp.length - book.length).endsWith("-");
};

export function acBookNumber(row: AcOutboxRow): AcBookNumber {
  const answered = row.ac_doc_no === null ? "" : row.ac_doc_no.trim();
  if (answered === "") {
    return {
      verdict: row.state === "sent" ? "not-recorded" : "not-yet",
      number: null,
      flagged: false,
    };
  }
  if (acSameNumber(answered, row.doc_no)) {
    return { verdict: "same", number: answered, flagged: false };
  }
  if (acPrefixedNumber(row.doc_no, answered)) {
    return { verdict: "prefixed", number: answered, flagged: false };
  }
  return { verdict: "different", number: answered, flagged: true };
}

export const AC_BOOK_DIFFERENT_FLAG = "Different number";

export function acBookDifferentNote(docNo: string, acDocNo: string): string {
  return `AutoCount filed this under its own number, ${acDocNo}. Anybody looking for`
    + ` ${docNo} in the account book will not find it.`;
}

export const AC_BOOK_NOT_RECORDED_NOTE =
  "It is in the account book, and the ERP kept no note of the number it went in under.";

export function acSendsMark(sends: number): string | null {
  return sends > 1 ? `×${sends}` : null;
}

export const acWhenIso = (row: AcOutboxRow): string | null => row.sent_at ?? row.created_at;

export const acDayKey = (row: AcOutboxRow): string => fmtDate(acWhenIso(row));

export function acWhenText(row: AcOutboxRow): string {
  const key = acDayKey(row);
  return AC_DMY.test(key) ? `${fmtDayMonth(acWhenIso(row))} ${fmtTime(acWhenIso(row))}` : AC_NO_VALUE;
}

export const AC_NO_DAY_LABEL = "No date recorded";

export function acDayLabel(key: string, now: number = Date.now()): string {
  if (!AC_DMY.test(key)) return AC_NO_DAY_LABEL;
  const today = fmtDate(new Date(now));
  if (key === today) return `Today · ${key}`;
  if (key === fmtDate(new Date(now - 86_400_000))) return `Yesterday · ${key}`;
  return key;
}

export type AcRegisterItem =
  | { kind: "day"; key: string; label: string }
  | { kind: "document"; key: string; group: AcDocGroup };

export function acRegisterItems(
  groups: AcDocGroup[],
  now: number = Date.now(),
): AcRegisterItem[] {
  const out: AcRegisterItem[] = [];
  let day: string | null = null;
  for (const g of groups) {
    const key = acDayKey(g.current);
    if (key !== day) {
      day = key;
      out.push({ kind: "day", key: `day ${key}`, label: acDayLabel(key, now) });
    }
    out.push({ kind: "document", key: g.key, group: g });
  }
  return out;
}

export const AC_SORTS = ["newest", "oldest"] as const;
export type AcSort = (typeof AC_SORTS)[number];
export const AC_DEFAULT_SORT: AcSort = "newest";

export const AC_SORT_LABEL: Record<AcSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
};

export const AC_SORTED_BY_LINE: Record<AcSort, string> = {
  newest: "Sorted by When, newest first",
  oldest: "Sorted by When, oldest first",
};

const acWhenTime = (row: AcOutboxRow): number => {
  const iso = acWhenIso(row);
  const t = iso === null ? NaN : new Date(iso).getTime();
  return Number.isFinite(t) ? t : -Infinity;
};

export function acSortGroups(groups: AcDocGroup[], sort: AcSort): AcDocGroup[] {
  const dir = sort === "newest" ? -1 : 1;
  return [...groups].sort((a, b) => dir * (acWhenTime(a.current) - acWhenTime(b.current)));
}

export const AC_DATE_RANGES = ["all", "today", "week", "month"] as const;
export type AcDateRange = (typeof AC_DATE_RANGES)[number];
export const AC_DEFAULT_DATE_RANGE: AcDateRange = "all";

export const AC_DATE_RANGE_LABEL: Record<AcDateRange, string> = {
  all: "All time",
  today: "Today",
  week: "Last 7 days",
  month: "This month",
};

export function acGroupsInRange(
  groups: AcDocGroup[],
  range: AcDateRange,
  now: number = Date.now(),
): AcDocGroup[] {
  if (range === "all") return groups;
  const today = fmtDate(new Date(now));
  if (range === "month") {
    const mm = today.slice(3);
    return groups.filter((g) => acDayKey(g.current).slice(3) === mm);
  }
  const days = range === "today" ? 1 : 7;
  const keys = new Set(
    Array.from({ length: days }, (_, i) => fmtDate(new Date(now - i * 86_400_000))),
  );
  return groups.filter((g) => keys.has(acDayKey(g.current)));
}

export function acShowingLine(shown: number, total: number): string {
  const noun = `document${total === 1 ? "" : "s"}`;
  return shown === 0
    ? `Showing none of ${total} ${noun}`
    : `Showing 1–${shown} of ${total} ${noun}`;
}
