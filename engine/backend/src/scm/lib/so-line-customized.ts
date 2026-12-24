export function customizedKey(remark: string | null | undefined): string {
  return (remark ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isCustomizedLine(remark: string | null | undefined): boolean {
  return customizedKey(remark) !== '';
}
