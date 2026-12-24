export interface ScanPage { key: string; file: unknown; pageNo: number; state: string }

export function nextToRead<R extends ScanPage>(rows: R[]): R | undefined {
  return rows.find(r => r.state === 'waiting'
    && !rows.some(o => o.file === r.file && o.pageNo < r.pageNo && (o.state === 'waiting' || o.state === 'reading')));
}

export function pagesToSkip<R extends ScanPage>(row: R, read: { pageNo?: number | null; pageCount?: number | null }, rows: R[]): string[] {
  if (read.pageNo != null && read.pageNo > 1) return [row.key];
  if (read.pageNo === 1 && read.pageCount != null && read.pageCount > 1) {
    const last = row.pageNo + read.pageCount - 1;
    return rows.filter(o => o.file === row.file && o.pageNo > row.pageNo && o.pageNo <= last && o.state !== 'recorded').map(o => o.key);
  }
  return [];
}
