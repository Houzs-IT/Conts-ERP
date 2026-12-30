/* The item remarks in the sales invoice's Edit panel (finance, 30 Dec 2026). A remark changes only what the invoice says,
   never its money, so it can be typed after the invoice is issued. */
import { takesLineRemark, type RemarkLine } from "../../vendor/scm/lib/si-line-remark";

type Line = RemarkLine & { id: string; item_code: string; description: string | null };

/** The remarks that differ from what is saved, by line. */
export const changedRemarks = (lines: readonly Line[], typed: Readonly<Partial<Record<string, string>>>): Array<{ itemId: string; notes: string }> =>
  lines.filter(takesLineRemark).flatMap((l) => {
    const notes = typed[l.id]?.trim();
    return notes === undefined || notes === (l.notes ?? "").trim() ? [] : [{ itemId: l.id, notes }];
  });

export function SalesInvoiceRemarks({ lines, typed, onChange }: {
  lines: readonly Line[];
  typed: Readonly<Partial<Record<string, string>>>;
  onChange: (lineId: string, text: string) => void;
}) {
  const open = lines.filter(takesLineRemark);
  if (open.length === 0) return null;
  return (
    <fieldset className="mt-4 border-t border-border pt-3">
      <legend className="sr-only">Item remarks</legend>
      <div className="text-[12px] text-ink-muted">Item remarks (printed in place of the description)</div>
      <div className="mt-2 flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-1">
        {open.map((l) => (
          <label key={l.id} className="grid grid-cols-1 items-start gap-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-3">
            <span className="min-w-0 pt-1.5">
              <span className="block break-words text-[13px] font-semibold text-ink">{l.item_code}</span>
              {l.description && <span className="block break-words text-[11px] text-ink-muted">{l.description}</span>}
            </span>
            <textarea
              rows={1}
              value={typed[l.id] ?? l.notes ?? ""}
              placeholder="No remark: the description is printed"
              onChange={(e) => onChange(l.id, e.target.value)}
              className="rounded-md border border-border bg-canvas px-2 py-1.5 text-[13px]"
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
