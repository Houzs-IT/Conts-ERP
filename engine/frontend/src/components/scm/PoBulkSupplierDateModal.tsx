// ----------------------------------------------------------------------------
// PoBulkSupplierDateModal — set ONE supplier-revised delivery date slot across a
// picked set of Purchase Orders, via POST /mfg-purchase-orders/bulk-supplier-date.
//
// Why it exists (owner 2026-08-03): a supplier who pushes a delivery date almost
// never pushes it for one order — they push it for everything in flight. Before
// this, that meant opening each PO and (before the sibling change to the PO
// editor) each LINE inside it. Here the operator ticks the POs in the list, picks
// the slot + date once, and the server fans it down.
//
// "Also update every line" defaults ON because leaving the lines behind is what
// made this tedious — but it stays a checkbox, since the header-only move is the
// right call when a PO's lines are individually managed.
//
// The server isolates each PO: locked ones (a Goods Receipt exists) and ones
// outside the active company come back in `skipped` with a reason instead of
// failing the batch, so this reports a partial result honestly rather than
// claiming a clean sweep.
// ----------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";
import { ModalOverlay } from "./DocumentRelationshipMapModal";
import { Button } from "../Button";
import { authedFetch, humanApiError } from "../../vendor/scm/lib/authed-fetch";
import { DateField } from "../../vendor/scm/components/DateField";
import { sendInGroups } from "../../lib/sendInGroups";
import { BULK_DATE_GROUP } from "./ProductionBulkSupplierDateModal";
import { userErrorText } from "../../lib/error-sentences";

/* Same unwrap PoAmendmentCreateModal uses: authedFetch's rejection carries the
   raw status + body, which humanApiError turns into a sentence. */
const plainError = (e: unknown): string => {
  const err = e as { status?: number; body?: string; message?: string };
  if (typeof err?.status === "number" && typeof err?.body === "string") {
    return humanApiError(err.status, err.body);
  }
  return userErrorText(err, "Something went wrong. Please try again.");
};

/** The three supplier-revised slots on a PO (mig 0026 / 0180). */
export type SupplierDateSlot = 2 | 3 | 4;

export type BulkSupplierDateResult = {
  slot: SupplierDateSlot;
  date: string;
  applyToLines: boolean;
  updated: Array<{ id: string; poNumber: string | null }>;
  skipped: Array<{ id: string; poNumber: string | null; reason: string }>;
};

export function PoBulkSupplierDateModal({
  open,
  poIds,
  onClose,
  onDone,
}: {
  open: boolean;
  /** The POs ticked in the list. */
  poIds: string[];
  onClose: () => void;
  /** Fired after a successful call so the caller can refetch + report. */
  onDone: (result: BulkSupplierDateResult) => void;
}) {
  const [slot, setSlot] = useState<SupplierDateSlot>(2);
  const [date, setDate] = useState("");
  const [applyToLines, setApplyToLines] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  /* After a stop part-way: the ids not confirmed, which the next press sends. */
  const [left, setLeft] = useState<string[] | null>(null);

  // Fresh inputs each time it opens — a date left over from the previous batch
  // is the kind of thing that quietly gets applied to the wrong set of POs.
  useEffect(() => {
    if (!open) return;
    setSlot(2);
    setDate("");
    setApplyToLines(true);
    setError(null);
    setBusy(false);
    setProgress(null);
    setLeft(null);
  }, [open]);

  const ids = left ?? poIds;
  const count = ids.length;
  const submit = async () => {
    if (!date || busy || count === 0) return;
    setBusy(true);
    setError(null);
    setProgress({ sent: 0, total: count });
    const run = await sendInGroups(
      ids,
      BULK_DATE_GROUP,
      (group) => authedFetch<BulkSupplierDateResult>("/mfg-purchase-orders/bulk-supplier-date", {
        method: "POST",
        body: JSON.stringify({ poIds: group, slot, date, applyToLines }),
      }),
      (sent) => setProgress({ sent, total: count }),
    );
    setBusy(false);
    setProgress(null);
    const merged: BulkSupplierDateResult = {
      slot, date, applyToLines,
      updated: run.results.flatMap((r) => r.updated),
      skipped: run.results.flatMap((r) => r.skipped),
    };
    if (run.error === null) {
      setLeft(null);
      onDone(merged);
      onClose();
      return;
    }
    const rest = ids.slice(run.sent);
    setLeft(rest);
    // What did save is reported and the list refreshed; the dialog stays open on the rest.
    if (run.results.length > 0) onDone(merged);
    const done = merged.updated.length;
    setError(
      `${plainError(run.error)} ${done} of ${count} ${count === 1 ? "purchase order" : "purchase orders"} ${done === 1 ? "was" : "were"} updated before it stopped. `
      + `The other ${rest.length} may not be: press "Apply to the remaining ${rest.length}" to finish them (an order already done is listed as already recorded).`,
    );
  };

  return (
    <ModalOverlay
      open={open}
      onClose={onClose}
      title="Set supplier delivery date"
      icon={<CalendarClock size={16} />}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={!date || busy || count === 0}>
            {busy
              ? progress && progress.total > BULK_DATE_GROUP ? `Applying… ${progress.sent} of ${progress.total}` : "Applying…"
              : left ? `Apply to the remaining ${count}` : `Apply to ${count} ${count === 1 ? "PO" : "POs"}`}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 text-[13px]">
        <p className="text-ink-muted">
          Sets one supplier-revised date on{" "}
          <strong className="text-ink">
            {count} selected {count === 1 ? "purchase order" : "purchase orders"}
          </strong>
          . Purchase orders with a Goods Receipt, or with that date already recorded, are skipped and listed after.
        </p>

        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Which date
          </span>
          <div className="flex gap-2">
            {([2, 3, 4] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSlot(s)}
                aria-pressed={slot === s}
                className={
                  slot === s
                    ? "flex-1 rounded-lg border border-primary bg-primary/10 px-3 py-2 text-[13px] font-semibold text-primary"
                    : "flex-1 rounded-lg border border-border px-3 py-2 text-[13px] text-ink hover:border-primary/50"
                }
              >
                Supplier Date {s}
              </button>
            ))}
          </div>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            New date
          </span>
          <DateField
            fullWidth
            value={date}
            onChange={(iso) => setDate(iso)}
            className="rounded-lg border border-border bg-surface px-3 py-2 text-[13px] text-ink outline-none focus:border-primary"
          />
        </label>

        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            checked={applyToLines}
            onChange={(e) => setApplyToLines(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="font-semibold text-ink">Also update every line</span>
            <span className="block text-[12px] text-ink-muted">
              Overwrites this slot on all lines, including lines that already have a
              date. Leave off to move only the PO header.
            </span>
          </span>
        </label>

        {error && (
          <div className="rounded-lg border border-[#B71C1C]/35 bg-[#B71C1C]/[0.07] px-3 py-2 text-[12px] text-[#B71C1C]">
            {error}
          </div>
        )}
      </div>
    </ModalOverlay>
  );
}
