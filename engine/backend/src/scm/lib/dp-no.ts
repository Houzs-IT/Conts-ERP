export function plateLetters(plate: string | null | undefined): string {
  const s = String(plate ?? '').trim().toUpperCase();
  const lead = s.match(/^[A-Z]+/);
  if (lead) return lead[0];
  const any = s.match(/[A-Z]+/);
  return any ? any[0] : 'XX';
}

export function dpDatePart(isoDate: string | null | undefined): string {
  const m = String(isoDate ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[1].slice(2) + m[2] + m[3] : '000000';
}

export function dpNoPrefix(isoDate: string, plate: string): string {
  return `DP-${dpDatePart(isoDate)}-${plateLetters(plate)}`;
}

export function nextDpSeq(existing: Iterable<string>, prefix: string): number {
  let max = 0;
  for (const dp of existing) {
    if (typeof dp !== 'string' || !dp.startsWith(prefix)) continue;
    const n = parseInt(dp.slice(prefix.length), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max + 1;
}

export function formatDpNo(prefix: string, seq: number): string {
  return `${prefix}${String(seq).padStart(2, '0')}`;
}

export function mintDpNo(isoDate: string, plate: string, existing: Iterable<string>): string {
  const prefix = dpNoPrefix(isoDate, plate);
  return formatDpNo(prefix, nextDpSeq(existing, prefix));
}
