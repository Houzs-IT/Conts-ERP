/**
 * The receipt photos on one claim (CONTS-0139): each photo picked is added to those already there, and any one can be
 * taken off. The engine keeps every file on the receipt (staff_receipt_files), up to MAX_CLAIM_FILES. Pure: node --test
 * imports it.
 */
/** Adds the picked files after the ones on the claim; those past `max` (MAX_CLAIM_FILES) are dropped and `refused` says so. */
export function addReceipts(current: readonly File[], picked: readonly File[], max: number): { files: File[]; refused: boolean } {
  const all = [...current, ...picked];
  return { files: all.slice(0, Math.max(max, current.length)), refused: all.length > max };
}

/** The receipts without the one at `index`; the list it came from is not changed. */
export const removeReceipt = (current: readonly File[], index: number): File[] => current.filter((_, position) => position !== index);
