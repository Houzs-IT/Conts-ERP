/**
 * A photo or file as the finance system compares it with the ones already in (engine conts/already-booked.ts): its size
 * and its SHA-256. The photo itself is not sent for this. Where one cannot be made (an old browser, a page not on https)
 * there is nothing to compare, and the rest of the check still runs.
 */
export interface FileMark { size: number; sha256: string }

/** One after another: a phone's memory never holds several full-size photos at once. */
export async function fileMarks(files: readonly Blob[]): Promise<FileMark[]> {
  const out: FileMark[] = [];
  for (const f of files) {
    try {
      const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
      out.push({ size: f.size, sha256: Array.from(sha, n => n.toString(16).padStart(2, '0')).join('') });
    } catch { /* nothing to compare */ }
  }
  return out;
}

/** What each line comes to, when there is more than one: a line that is a whole bill already in. On a claim for several
 *  purchase orders it is what each order comes to, though its cost goes to two projects. */
export function lineSens(lines: readonly { amountSen: number; purchaseOrderId?: string }[]): number[] {
  const sens = new Map<string, number>();
  lines.forEach((l, i) => { const of = l.purchaseOrderId ?? `line ${i}`; sens.set(of, (sens.get(of) ?? 0) + l.amountSen); });
  return sens.size > 1 ? [...sens.values()] : [];
}
