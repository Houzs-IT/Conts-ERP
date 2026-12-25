/**
 * Which areas open an uploaded file, for office staff. The file's KIND decides together with what it is attached to:
 * being let into Units or Operations shows a unit's photos and its repairs, not its owner's statements. Used by the
 * download itself (functions/api/documents/[id]/download.ts) and by the lists that name files, so a list never offers a
 * file its reader cannot open. Management opens everything; owners and field staff have their own rules in download.ts.
 * Pure: unit-tested in src/lib/fileAccess.test.mjs.
 */
export interface FileFacts { kind: string; unit_id?: string | null; owner_id?: string | null; task_id?: string | null; maintenance_id?: string | null }

const MEDIA = new Set(['photo', 'video']);
const OWNER_MONEY = new Set(['statement', 'invoice', 'payout_advice']);

export function areasForFile(d: FileFacts): readonly string[] {
  const isMedia = MEDIA.has(d.kind);
  if (d.task_id) return ['operations', 'cleaning', 'properties'];
  if (d.maintenance_id) {
    // What was paid for the job, and to whom, is for those who run repairs and those who pay for them.
    if (isMedia) return ['operations', 'maintenance', 'properties'];
    return d.kind === 'pod' || d.kind === 'other'
      ? ['operations', 'maintenance', 'properties', 'finance', 'deductions']
      : ['operations', 'maintenance', 'finance', 'deductions'];
  }
  if (d.unit_id) {
    if (isMedia) return ['properties', 'operations'];
    if (OWNER_MONEY.has(d.kind)) return ['owners', 'finance'];
    if (d.kind === 'receipt') return ['properties', 'owners', 'deductions', 'finance'];
    if (d.kind === 'inspection') return ['properties', 'operations'];
    // Contracts, and any kind added later: the people who keep the unit's papers.
    return ['properties', 'owners', 'contracts', 'finance'];
  }
  if (d.owner_id) return ['owners', 'finance'];
  // Attached to nothing: a clock-in selfie is HR's, a scanned bill waiting to be recorded is finance's.
  if (isMedia) return ['hr'];
  return d.kind === 'receipt' ? ['finance', 'deductions'] : ['owners', 'finance'];
}

/** Whether someone with these levels may open the file. `levels`: area key to level, as levelsFor gives them. */
export const mayOpenFile = (levels: Readonly<Record<string, string>>, d: FileFacts): boolean =>
  areasForFile(d).some(a => (levels[a] ?? 'none') !== 'none');
